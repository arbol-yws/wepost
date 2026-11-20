import fs from "fs";
import path from "path";
import crypto from "crypto";
import axios from "axios";
import FormData from "form-data";
import * as cheerio from "cheerio";
import { prisma } from "../lib/prisma";
import { ConfigManager } from "./config";
import { simpleMarkdownToHtml, extractDigest, applyWechatInlineStyles } from "./markdown";

const COVER_VALIDITY_MS = 2.5 * 24 * 60 * 60 * 1000; // 2.5 天 (微信临时素材有效期3天)

export class WeChatService {
  private static instance: WeChatService;
  private configManager = ConfigManager.getInstance();

  private constructor() {}

  public static getInstance(): WeChatService {
    if (!WeChatService.instance) {
      WeChatService.instance = new WeChatService();
    }
    return WeChatService.instance;
  }

  /**
   * 列出系统当前所有已授权/已配置的微信公众号账号（优先从 PostgreSQL 数据库读取）
   */
  public async listConfiguredAccounts() {
    try {
      const dbAccounts = await prisma.wechatAccount.findMany({
        select: {
          id: true,
          name: true,
          appid: true,
          accountType: true,
          authStatus: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
      });
      if (dbAccounts.length > 0) {
        return dbAccounts;
      }
    } catch (e: any) {
      console.warn("[WeChatService] 查询数据库账号失败:", e.message);
    }

    return this.configManager.getConfig().accounts.map((a) => ({
      name: a.name || a.appid,
      appid: a.appid,
      accountType: "service",
      authStatus: "active",
    }));
  }

  /**
   * 获取或自动在数据库注册目标公众号账号
   */
  public async getAccount(appid: string) {
    let account = await prisma.wechatAccount.findUnique({
      where: { appid },
    });

    if (!account) {
      // 检查配置文件或环境变量中是否有该账号
      const secret = await this.configManager.getAccountSecret(appid);
      const conf = this.configManager.getConfig().accounts.find((a) => a.appid === appid);

      account = await prisma.wechatAccount.create({
        data: {
          appid,
          appsecret: secret,
          name: conf?.name || `公众号_${appid.slice(-6)}`,
          accountType: "service",
          authType: "direct",
          authStatus: "active",
        },
      });
    }

    return account;
  }

  /**
   * 获取或刷新 AccessToken，完全持久化在 PostgreSQL 数据库中
   */
  public async getAccessToken(appid: string, forceRefresh = false): Promise<string> {
    const account = await this.getAccount(appid);
    const now = new Date();

    // 如果数据库中的 Token 存在且有超过 5 分钟有效期，直接复用
    if (
      !forceRefresh &&
      account.accessToken &&
      account.tokenExpiresAt &&
      account.tokenExpiresAt.getTime() > now.getTime() + 5 * 60 * 1000
    ) {
      return account.accessToken;
    }

    const appsecret = account.appsecret || (await this.configManager.getAccountSecret(appid));

    const res = await axios.get("https://api.weixin.qq.com/cgi-bin/token", {
      params: {
        grant_type: "client_credential",
        appid,
        secret: appsecret,
      },
      timeout: 10000,
    });

    const data = res.data;
    if (data.errcode && data.errcode !== 0) {
      if (data.errcode === 40164) {
        throw new Error(
          `微信 IP 白名单拦截 [40164]: ${data.errmsg}。请在微信公众号后台 (mp.weixin.qq.com) 将服务器 IP 添加到白名单。`
        );
      }
      throw new Error(`获取微信 AccessToken 失败 [${data.errcode}]: ${data.errmsg}`);
    }

    const token = data.access_token;
    const expiresIn = data.expires_in || 7200;
    const expiresAt = new Date(Date.now() + (expiresIn - 300) * 1000);

    // 持久化更新到 PostgreSQL
    await prisma.wechatAccount.update({
      where: { id: account.id },
      data: {
        accessToken: token,
        tokenExpiresAt: expiresAt,
        authStatus: "active",
      },
    });

    return token;
  }

  /**
   * 加载图片文件 Buffer (支持 HTTP/HTTPS URL、Base64 Data URI / 纯 Base64 与本地文件路径)
   */
  private async loadImageBuffer(imagePathOrUrl: string): Promise<{ buffer: Buffer; filename: string }> {
    // 1. 处理 Base64 Data URI (如 data:image/png;base64,iVBOR...)
    if (imagePathOrUrl.startsWith("data:image/")) {
      const match = imagePathOrUrl.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
      if (match) {
        const ext = match[1] === "jpeg" ? "jpg" : match[1];
        const buffer = Buffer.from(match[2], "base64");
        return {
          buffer,
          filename: `base64_${Date.now()}.${ext}`,
        };
      }
    }

    // 2. 处理纯 Base64 编码字符串 (常见魔数: iVBORw0KGgo= 为 PNG, /9j/ 为 JPEG, R0lGOD 为 GIF)
    if (imagePathOrUrl.startsWith("iVBORw") || imagePathOrUrl.startsWith("/9j/") || imagePathOrUrl.startsWith("R0lGOD")) {
      const ext = imagePathOrUrl.startsWith("iVBORw") ? "png" : imagePathOrUrl.startsWith("/9j/") ? "jpg" : "gif";
      const buffer = Buffer.from(imagePathOrUrl, "base64");
      return {
        buffer,
        filename: `raw_base64_${Date.now()}.${ext}`,
      };
    }

    // 3. 处理网络图片 URL
    if (imagePathOrUrl.startsWith("http://") || imagePathOrUrl.startsWith("https://")) {
      const res = await axios.get(imagePathOrUrl, {
        responseType: "arraybuffer",
        timeout: 15000,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
      });
      const contentType = String(res.headers["content-type"] || "image/jpeg");
      const ext = contentType.includes("png") ? "png" : contentType.includes("gif") ? "gif" : "jpg";
      return {
        buffer: Buffer.from(res.data),
        filename: `image_${Date.now()}.${ext}`,
      };
    }

    // 4. 处理本地文件路径或已上传至图片目录的文件名
    let resolvedPath = path.resolve(imagePathOrUrl);
    const imageDir = process.env.IMAGE_DIR || path.resolve(process.cwd(), "data/images");

    if (!fs.existsSync(resolvedPath)) {
      const stripped = imagePathOrUrl.replace(/^\/uploads\//, "");
      const inImageDir = path.resolve(imageDir, stripped);
      if (fs.existsSync(inImageDir)) {
        resolvedPath = inImageDir;
      } else if (fs.existsSync(path.resolve(process.cwd(), imagePathOrUrl))) {
        resolvedPath = path.resolve(process.cwd(), imagePathOrUrl);
      } else {
        throw new Error(`找不到本地图片文件: ${imagePathOrUrl} (在工作区与图片目录 ${imageDir} 均未找到)`);
      }
    }

    const buffer = fs.readFileSync(resolvedPath);
    const filename = path.basename(resolvedPath);
    return { buffer, filename };
  }

  /**
   * 上传封面图（永久素材），持久化记录在 PostgreSQL wechat_image_assets 表
   */
  public async uploadCover(appid: string, coverPathOrUrl: string): Promise<string> {
    // 0. 支持直接传入已存在的微信 thumb_media_id (纯字符数字下划线且长度大于20)
    if (
      /^[a-zA-Z0-9_-]{20,80}$/.test(coverPathOrUrl) &&
      !coverPathOrUrl.endsWith(".jpg") &&
      !coverPathOrUrl.endsWith(".png") &&
      !coverPathOrUrl.endsWith(".jpeg")
    ) {
      return coverPathOrUrl;
    }

    const account = await this.getAccount(appid);
    const { buffer, filename } = await this.loadImageBuffer(coverPathOrUrl);
    const hash = crypto.createHash("sha256").update(buffer).digest("hex");

    // 1. 查询数据库缓存 (永久素材永久有效)
    const existing = await prisma.wechatImageAsset.findUnique({
      where: {
        accountId_originUrlHash_assetType: {
          accountId: account.id,
          originUrlHash: hash,
          assetType: "thumb",
        },
      },
    });

    if (existing && existing.wechatMediaId) {
      return existing.wechatMediaId;
    }

    // 2. 调用微信接口上传永久素材 (草稿箱要求封面必须为永久素材)
    const token = await this.getAccessToken(appid);
    const form = new FormData();
    form.append("media", buffer, { filename });

    console.log(`[UploadCover] 正在上传微信永久素材, appid=${appid}, filename=${filename}, size=${buffer.length}`);
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${token}&type=image`,
      form,
      {
        headers: form.getHeaders(),
        timeout: 25000,
      }
    );

    console.log(`[UploadCover] 微信永久素材接口返回:`, JSON.stringify(res.data));

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`上传封面永久素材失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    const thumbMediaId = res.data.media_id || res.data.thumb_media_id;
    if (!thumbMediaId) {
      throw new Error(`微信未返回永久素材 media_id: ${JSON.stringify(res.data)}`);
    }

    // 3. 持久化到 PostgreSQL 永久缓存
    await prisma.wechatImageAsset.upsert({
      where: {
        accountId_originUrlHash_assetType: {
          accountId: account.id,
          originUrlHash: hash,
          assetType: "thumb",
        },
      },
      update: {
        wechatMediaId: thumbMediaId,
        wechatUrl: res.data.url || "",
        createdAt: new Date(),
      },
      create: {
        accountId: account.id,
        originUrlHash: hash,
        originUrl: coverPathOrUrl.slice(0, 500),
        wechatUrl: res.data.url || "",
        wechatMediaId: thumbMediaId,
        assetType: "thumb",
      },
    });

    return thumbMediaId;
  }

  /**
   * 上传图文正文内图片，永久存储在 PostgreSQL 映射表中
   */
  public async uploadContentImage(appid: string, imagePathOrUrl: string): Promise<string> {
    const account = await this.getAccount(appid);

    // 1. 先用 URL 哈希查数据库
    const urlHash = crypto.createHash("sha256").update(imagePathOrUrl).digest("hex");
    const cachedByUrl = await prisma.wechatImageAsset.findUnique({
      where: {
        accountId_originUrlHash_assetType: {
          accountId: account.id,
          originUrlHash: urlHash,
          assetType: "uploadimg",
        },
      },
    });
    if (cachedByUrl) return cachedByUrl.wechatUrl;

    const { buffer, filename } = await this.loadImageBuffer(imagePathOrUrl);
    const contentHash = crypto.createHash("sha256").update(buffer).digest("hex");

    // 2. 再用图片内容哈希查数据库
    const cachedByContent = await prisma.wechatImageAsset.findUnique({
      where: {
        accountId_originUrlHash_assetType: {
          accountId: account.id,
          originUrlHash: contentHash,
          assetType: "uploadimg",
        },
      },
    });
    if (cachedByContent) return cachedByContent.wechatUrl;

    // 3. 调用微信接口上传正文图
    const token = await this.getAccessToken(appid);
    const form = new FormData();
    form.append("media", buffer, { filename });

    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${token}`,
      form,
      {
        headers: form.getHeaders(),
        timeout: 20000,
      }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`上传正文图片失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    if (!res.data.url) {
      throw new Error(`微信未返回图片 URL: ${JSON.stringify(res.data)}`);
    }

    const wechatUrl = res.data.url;

    // 4. 持久化到 PostgreSQL
    await prisma.wechatImageAsset.upsert({
      where: {
        accountId_originUrlHash_assetType: {
          accountId: account.id,
          originUrlHash: contentHash,
          assetType: "uploadimg",
        },
      },
      update: { wechatUrl },
      create: {
        accountId: account.id,
        originUrlHash: contentHash,
        originUrl: imagePathOrUrl.slice(0, 500),
        wechatUrl,
        assetType: "uploadimg",
      },
    });

    return wechatUrl;
  }

  /**
   * 处理文章正文排版与图片转链
   */
  public async processArticleBody(
    appid: string,
    rawContent: string,
    contentImages?: string[]
  ): Promise<string> {
    let html = simpleMarkdownToHtml(rawContent);

    if (contentImages && contentImages.length > 0) {
      for (let i = 0; i < contentImages.length; i++) {
        const imgTarget = contentImages[i];
        const placeholder1 = new RegExp(`\\{\\{image_${i + 1}\\}\\}`, "gi");
        const placeholder2 = new RegExp(`\\[图片\\s*${i + 1}\\]`, "gi");

        if (placeholder1.test(html) || placeholder2.test(html)) {
          const wechatUrl = await this.uploadContentImage(appid, imgTarget);
          html = html.replace(placeholder1, `<img src="${wechatUrl}" />`);
          html = html.replace(placeholder2, `<img src="${wechatUrl}" />`);
        }
      }
    }

    const $ = cheerio.load(html, null, false);
    const imgEls = $("img").toArray();

    for (const el of imgEls) {
      const src = $(el).attr("src");
      if (!src) continue;
      if (src.includes("mmbiz.qpic.cn")) continue;

      try {
        const wechatUrl = await this.uploadContentImage(appid, src);
        $(el).attr("src", wechatUrl);
      } catch (err: any) {
        console.warn(`[WeChatService] 转链图片失败: ${src}`, err.message);
      }
    }

    return applyWechatInlineStyles($.html());
  }

  /**
   * 1. create_draft — 创建草稿并持久化至 PostgreSQL (支持 only_local: true 仅保存本地)
   */
  public async createDraft(params: {
    appid: string;
    title: string;
    content: string;
    cover_image: string;
    digest?: string;
    author?: string;
    content_images?: string[];
    only_local?: boolean;
  }): Promise<{ success: boolean; local_id: string; media_id?: string; article_id?: string; message: string; only_local?: boolean }> {
    const { appid, title, content, cover_image, author = "社长", content_images, only_local = false } = params;
    const account = await this.getAccount(appid);
    const digest = params.digest?.trim() || extractDigest(content, 120);

    // 如果指定仅保存本地草稿，不调用微信接口，直接持久化写入数据库
    if (only_local) {
      const article = await prisma.article.create({
        data: {
          accountId: account.id,
          title,
          author,
          digest,
          contentHtml: content,
          coverImageUrl: cover_image,
          articleType: "news",
          syncStatus: "local",
        },
      });

      return {
        success: true,
        only_local: true,
        local_id: article.id,
        message: "草稿已成功保存至本地数据库（待推送状态）。您可在 Web 管理后台预览确认，或调用 push_draft_to_wechat 推送至微信",
      };
    }

    // 默认模式：上传封面永久素材并立即推送到微信草稿箱
    // 1. 上传封面永久素材并持久化缓存
    const thumbMediaId = await this.uploadCover(appid, cover_image);

    // 2. 处理正文及图片转链
    const processedContent = await this.processArticleBody(appid, content, content_images);

    // 3. 调用微信 draft/add
    const token = await this.getAccessToken(appid);
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
      {
        articles: [
          {
            title,
            author,
            digest,
            content: processedContent,
            thumb_media_id: thumbMediaId,
            need_open_comment: 1,
            only_fans_can_comment: 0,
          },
        ],
      },
      { timeout: 20000 }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`创建微信草稿失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    const mediaId = res.data.media_id;
    const articleId = res.data.item?.[0]?.article_id;

    // 4. 写入 PostgreSQL 数据库
    const article = await prisma.article.create({
      data: {
        accountId: account.id,
        title,
        author,
        digest,
        contentHtml: content,
        contentWechat: processedContent,
        coverImageUrl: cover_image,
        thumbMediaId,
        mediaId,
        articleType: "news",
        syncStatus: "pushed",
      },
    });

    return {
      success: true,
      only_local: false,
      local_id: article.id,
      media_id: mediaId,
      article_id: articleId,
      message: "草稿已成功创建并直接推送到微信官方草稿箱",
    };
  }

  /**
   * 1.1 create_newspic_draft — 创建微信公众号图片消息（小绿书/贴图）草稿
   */
  public async createNewspicDraft(params: {
    appid: string;
    title: string;
    content: string;
    images: string[];
    author?: string;
    only_local?: boolean;
  }): Promise<{ success: boolean; local_id: string; media_id?: string; article_id?: string; article_type: string; message: string; only_local?: boolean }> {
    const { appid, title, content, images, author = "社长", only_local = false } = params;
    if (!images || !Array.isArray(images) || images.length === 0) {
      throw new Error("小绿书（贴图）消息至少需要提供 1 张图片，上限 20 张");
    }
    if (images.length > 20) {
      throw new Error(`图片数量超过微信限制 (最多20张，当前传入 ${images.length} 张)`);
    }

    const account = await this.getAccount(appid);

    // 1. 将所有图片上传为永久素材 (自动哈希去重复用)
    const mediaIds: string[] = [];
    for (let i = 0; i < images.length; i++) {
      console.log(`[Newspic] 正在处理第 ${i + 1}/${images.length} 张图片...`);
      const mediaId = await this.uploadCover(appid, images[i]);
      mediaIds.push(mediaId);
    }

    const coverImageUrl = images[0];
    const thumbMediaId = mediaIds[0];

    // 如果指定仅保存本地待推送
    if (only_local) {
      const article = await prisma.article.create({
        data: {
          accountId: account.id,
          title: title.slice(0, 32),
          author,
          digest: content.slice(0, 120),
          contentHtml: content,
          contentWechat: JSON.stringify({ images, mediaIds }),
          coverImageUrl,
          thumbMediaId,
          articleType: "newspic",
          syncStatus: "local",
        },
      });

      return {
        success: true,
        only_local: true,
        local_id: article.id,
        article_type: "newspic",
        message: "小绿书（贴图）草稿已成功保存至本地数据库（待推送状态）。您可在 Web 后台预览确认，或调用 push_draft_to_wechat 推送至微信",
      };
    }

    // 默认模式：立即推送到微信草稿箱
    const token = await this.getAccessToken(appid);
    console.log(`[Newspic] 正在调用微信 draft/add 接口推送图片消息 (newspic)...`);
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
      {
        articles: [
          {
            article_type: "newspic",
            title: title.slice(0, 32),
            author,
            digest: content.slice(0, 120),
            content,
            image_info: {
              image_list: mediaIds.map((id) => ({ image_media_id: id })),
            },
            need_open_comment: 1,
            only_fans_can_comment: 0,
          },
        ],
      },
      { timeout: 25000 }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`创建小绿书草稿失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    const mediaId = res.data.media_id;
    const articleId = res.data.item?.[0]?.article_id;

    const article = await prisma.article.create({
      data: {
        accountId: account.id,
        title: title.slice(0, 32),
        author,
        digest: content.slice(0, 120),
        contentHtml: content,
        contentWechat: JSON.stringify({ images, mediaIds }),
        coverImageUrl,
        thumbMediaId,
        mediaId,
        articleType: "newspic",
        syncStatus: "pushed",
      },
    });

    return {
      success: true,
      only_local: false,
      local_id: article.id,
      media_id: mediaId,
      article_id: articleId,
      article_type: "newspic",
      message: "小绿书（贴图）草稿已成功创建并直接推送到微信官方草稿箱",
    };
  }

  /**
   * 1.2 push_draft_to_wechat — 将本地草稿推送到微信官方草稿箱 (兼容文章与小绿书贴图)
   */
  public async pushDraftToWechat(params: {
    appid: string;
    local_id: string;
    content_images?: string[];
  }): Promise<{ success: boolean; local_id: string; media_id: string; article_id?: string; message: string }> {
    const { appid, local_id, content_images } = params;
    const account = await this.getAccount(appid);

    const article = await prisma.article.findFirst({
      where: {
        id: local_id,
        accountId: account.id,
      },
    });

    if (!article) {
      throw new Error(`找不到指定的本地草稿: local_id=${local_id}, appid=${appid}`);
    }

    // A. 小绿书 / 贴图推送逻辑
    if (article.articleType === "newspic") {
      let imagesToUpload: string[] = [];
      let cachedMediaIds: string[] = [];
      try {
        const parsed = JSON.parse(article.contentWechat || "{}");
        if (Array.isArray(parsed.images)) imagesToUpload = parsed.images;
        if (Array.isArray(parsed.mediaIds)) cachedMediaIds = parsed.mediaIds;
      } catch {}

      if (imagesToUpload.length === 0 && article.coverImageUrl) {
        imagesToUpload = [article.coverImageUrl];
      }

      const mediaIds: string[] = [];
      for (let i = 0; i < imagesToUpload.length; i++) {
        const id = cachedMediaIds[i] || (await this.uploadCover(appid, imagesToUpload[i]));
        mediaIds.push(id);
      }

      const token = await this.getAccessToken(appid);
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
        {
          articles: [
            {
              article_type: "newspic",
              title: article.title.slice(0, 32),
              author: article.author || "社长",
              digest: (article.digest || article.contentHtml).slice(0, 120),
              content: article.contentHtml,
              image_info: {
                image_list: mediaIds.map((id) => ({ image_media_id: id })),
              },
              need_open_comment: article.needOpenComment ?? 1,
              only_fans_can_comment: article.onlyFansCanComment ?? 0,
            },
          ],
        },
        { timeout: 25000 }
      );

      if (res.data.errcode && res.data.errcode !== 0) {
        throw new Error(`推送小绿书草稿到微信失败 [${res.data.errcode}]: ${res.data.errmsg}`);
      }

      const mediaId = res.data.media_id;
      const articleId = res.data.item?.[0]?.article_id;

      await prisma.article.update({
        where: { id: article.id },
        data: {
          mediaId,
          thumbMediaId: mediaIds[0],
          syncStatus: "pushed",
          updatedAt: new Date(),
        },
      });

      return {
        success: true,
        local_id: article.id,
        media_id: mediaId,
        article_id: articleId,
        message: "小绿书（贴图）草稿已成功推送到微信官方草稿箱",
      };
    }

    // B. 普通图文文章推送逻辑
    if (!article.coverImageUrl) {
      throw new Error(`该本地草稿缺少封面图 coverImageUrl，无法推送到微信`);
    }

    // 1. 上传封面永久素材
    const thumbMediaId = await this.uploadCover(appid, article.coverImageUrl);

    // 2. 处理正文及图片转链
    const processedContent = await this.processArticleBody(appid, article.contentHtml, content_images);

    // 3. 摘要
    const digest = article.digest || extractDigest(article.contentHtml, 120);

    // 4. 调用微信 draft/add
    const token = await this.getAccessToken(appid);
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
      {
        articles: [
          {
            title: article.title,
            author: article.author || "社长",
            digest,
            content: processedContent,
            thumb_media_id: thumbMediaId,
            need_open_comment: article.needOpenComment ?? 1,
            only_fans_can_comment: article.onlyFansCanComment ?? 0,
          },
        ],
      },
      { timeout: 20000 }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`推送草稿到微信失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    const mediaId = res.data.media_id;
    const articleId = res.data.item?.[0]?.article_id;

    // 5. 更新本地数据库状态为 pushed
    await prisma.article.update({
      where: { id: article.id },
      data: {
        mediaId,
        thumbMediaId,
        contentWechat: processedContent,
        digest,
        syncStatus: "pushed",
        updatedAt: new Date(),
      },
    });

    return {
      success: true,
      local_id: article.id,
      media_id: mediaId,
      article_id: articleId,
      message: "本地草稿已成功推送到微信官方草稿箱",
    };
  }

  /**
   * 2. list_drafts — 列出草稿并同步更新数据库
   */
  public async listDrafts(params: {
    appid: string;
    offset?: number;
    count?: number;
  }) {
    const { appid, offset = 0, count = 20 } = params;
    const account = await this.getAccount(appid);
    const token = await this.getAccessToken(appid);

    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/draft/batchget?access_token=${token}`,
      {
        offset,
        count: Math.min(count, 20),
        no_content: 0,
      },
      { timeout: 15000 }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`获取草稿列表失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    const items = res.data.item || [];
    const drafts = [];

    for (const it of items) {
      const firstArticle = it.content?.news_item?.[0] || {};
      const mediaId = it.media_id;
      const articleType = firstArticle.article_type === "newspic" ? "newspic" : "draft";

      // 同步到数据库
      await prisma.article.upsert({
        where: { id: (await prisma.article.findFirst({ where: { accountId: account.id, mediaId } }))?.id || "not-found" },
        update: {
          title: firstArticle.title || "未命名草稿",
          author: firstArticle.author || undefined,
          digest: firstArticle.digest || undefined,
          coverImageUrl: firstArticle.thumb_url || undefined,
          thumbMediaId: firstArticle.thumb_media_id || undefined,
          contentHtml: firstArticle.content || "",
          syncStatus: "pushed",
          articleType,
        },
        create: {
          accountId: account.id,
          mediaId,
          title: firstArticle.title || "未命名草稿",
          author: firstArticle.author || undefined,
          digest: firstArticle.digest || undefined,
          coverImageUrl: firstArticle.thumb_url || undefined,
          thumbMediaId: firstArticle.thumb_media_id || undefined,
          contentHtml: firstArticle.content || "",
          syncStatus: "pushed",
          articleType,
        },
      });

      drafts.push({
        media_id: it.media_id,
        title: firstArticle.title || "未命名草稿",
        author: firstArticle.author || undefined,
        digest: firstArticle.digest || undefined,
        update_time: it.update_time
          ? new Date(it.update_time * 1000).toISOString()
          : new Date().toISOString(),
      });
    }

    return {
      total_count: res.data.total_count || 0,
      item_count: res.data.item_count || drafts.length,
      drafts,
    };
  }

  /**
   * 3. get_draft — 读取一篇草稿
   */
  public async getDraft(params: {
    appid: string;
    media_id: string;
  }) {
    const { appid, media_id } = params;
    const token = await this.getAccessToken(appid);

    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/draft/get?access_token=${token}`,
      { media_id },
      { timeout: 15000 }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`读取草稿失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    const firstArticle = res.data.news_item?.[0];
    if (!firstArticle) {
      throw new Error(`草稿内无图文内容: ${media_id}`);
    }

    return {
      title: firstArticle.title || "",
      content: firstArticle.content || "",
      cover_media_id: firstArticle.thumb_media_id || "",
      digest: firstArticle.digest || "",
      author: firstArticle.author || "",
      update_time: firstArticle.update_time
        ? new Date(firstArticle.update_time * 1000).toISOString()
        : undefined,
    };
  }

  /**
   * 4. update_draft — 更新草稿并同步更新数据库
   */
  public async updateDraft(params: {
    appid: string;
    media_id: string;
    title: string;
    content: string;
    cover_image: string;
    digest?: string;
    author?: string;
    content_images?: string[];
  }): Promise<{ success: boolean; media_id: string }> {
    const { appid, media_id, title, content, cover_image, author = "社长", content_images } = params;
    const account = await this.getAccount(appid);

    const thumbMediaId = await this.uploadCover(appid, cover_image);
    const processedContent = await this.processArticleBody(appid, content, content_images);
    const digest = params.digest?.trim() || extractDigest(content, 120);

    const token = await this.getAccessToken(appid);
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/draft/update?access_token=${token}`,
      {
        media_id,
        index: 0,
        articles: {
          title,
          author,
          digest,
          content: processedContent,
          thumb_media_id: thumbMediaId,
          need_open_comment: 1,
          only_fans_can_comment: 0,
        },
      },
      { timeout: 20000 }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`更新草稿失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    // 同步更新 PostgreSQL 数据库
    await prisma.article.updateMany({
      where: { accountId: account.id, mediaId: media_id },
      data: {
        title,
        author,
        digest,
        contentHtml: content,
        contentWechat: processedContent,
        coverImageUrl: cover_image,
        thumbMediaId,
        updatedAt: new Date(),
      },
    });

    return {
      success: true,
      media_id,
    };
  }

  /**
   * 5. delete_draft — 删除草稿并同步从数据库移除
   */
  public async deleteDraft(params: {
    appid: string;
    media_id: string;
  }): Promise<{ success: boolean; media_id: string }> {
    const { appid, media_id } = params;
    const account = await this.getAccount(appid);
    const token = await this.getAccessToken(appid);

    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/draft/delete?access_token=${token}`,
      { media_id },
      { timeout: 15000 }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`删除草稿失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    // 从数据库中删除记录
    await prisma.article.deleteMany({
      where: { accountId: account.id, mediaId: media_id },
    });

    return {
      success: true,
      media_id,
    };
  }

  /**
   * 6. publish_draft — 正式发布草稿 (支持“发表”与“群发”两种形态)
   * - "publish": 发表模式（默认，freepublish，不占用群发次数，无手机强打扰，生成永久公开长效链接并在主页展示）
   * - "mass_send": 群发模式（向所有关注者推送手机强提醒，占用公众号每日/月群发配额）
   */
  public async publishDraft(params: {
    appid: string;
    media_id?: string;
    local_id?: string;
    publish_type?: "publish" | "mass_send";
    send_ignore_reprint?: number;
  }): Promise<{
    success: boolean;
    publish_type: string;
    media_id: string;
    publish_id?: string;
    msg_id?: number | string;
    message: string;
  }> {
    const { appid, publish_type = "publish", send_ignore_reprint = 0 } = params;
    let { media_id, local_id } = params;
    const account = await this.getAccount(appid);

    let article: any = null;
    if (local_id) {
      article = await prisma.article.findFirst({
        where: { id: local_id, accountId: account.id },
      });
      if (!article) {
        throw new Error(`找不到指定的本地草稿记录: local_id=${local_id}`);
      }
      if (!media_id) {
        media_id = article.mediaId || undefined;
      }
    }

    // 若本地记录尚未推送到微信草稿箱，自动先执行推送
    if (!media_id) {
      if (article) {
        console.log(`[Publish] 文章尚未入微信草稿箱，正在自动先推送到草稿箱...`);
        const pushRes = await this.pushDraftToWechat({
          appid,
          local_id: article.id,
        });
        media_id = pushRes.media_id;
      } else {
        throw new Error("请提供有效的 media_id 或 local_id");
      }
    }

    const token = await this.getAccessToken(appid);

    // 模式 A: 群发模式 (向所有粉丝推送强通知，消耗公众号每日/月群发配额)
    if (publish_type === "mass_send") {
      console.log(`[Publish] 正在执行微信官方【群发消息 (mass_send)】...`);
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/message/mass/sendall?access_token=${token}`,
        {
          filter: {
            is_to_all: true,
          },
          mpnews: {
            media_id,
          },
          msgtype: "mpnews",
          send_ignore_reprint,
        },
        { timeout: 25000 }
      );

      if (res.data.errcode && res.data.errcode !== 0) {
        throw new Error(`微信群发失败 [${res.data.errcode}]: ${res.data.errmsg}`);
      }

      const msgId = res.data.msg_id;

      // 更新数据库状态
      await prisma.article.updateMany({
        where: { accountId: account.id, mediaId: media_id },
        data: {
          syncStatus: "published",
          articleType: "mass_send",
          publishedAt: new Date(),
          updatedAt: new Date(),
        },
      });

      return {
        success: true,
        publish_type: "mass_send",
        media_id,
        msg_id: msgId,
        message: "微信群发任务已成功提交！微信将向全部关注粉丝推送手机消息通知（消耗公众号群发配额）",
      };
    }

    // 模式 B: 发表模式 (freepublish，不消耗群发配额，无手机强打扰，生成永久公开链接并在公众号主页展示)
    console.log(`[Publish] 正在执行微信官方【发表 (freepublish)】...`);
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/freepublish/submit?access_token=${token}`,
      { media_id },
      { timeout: 25000 }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`微信发表失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    const publishId = res.data.publish_id;

    // 更新数据库状态
    await prisma.article.updateMany({
      where: { accountId: account.id, mediaId: media_id },
      data: {
        syncStatus: "published",
        articleType: "freepublish",
        publishedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    return {
      success: true,
      publish_type: "publish",
      media_id,
      publish_id: publishId,
      message: "微信发表任务已成功提交！微信后台审核通过后将生成永久公开阅读链接并在公众号主页展示（不占用群发次数）",
    };
  }

  /**
   * 7. get_publish_status — 查询发表任务审核与发布状态，发布成功可获取永久公开文章链接
   */
  public async getPublishStatus(params: {
    appid: string;
    publish_id: string;
  }): Promise<{
    success: boolean;
    publish_id: string;
    publish_status: number;
    status_desc: string;
    article_id?: string;
    article_url?: string;
  }> {
    const { appid, publish_id } = params;
    const account = await this.getAccount(appid);
    const token = await this.getAccessToken(appid);

    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/freepublish/get?access_token=${token}`,
      { publish_id },
      { timeout: 15000 }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`查询发表状态失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    const status = res.data.publish_status; // 0: 成功, 1: 发布中, 2: 原创失败, 3: 常规失败
    let statusDesc = "发布中";
    if (status === 0) statusDesc = "发布成功";
    else if (status === 1) statusDesc = "正在发布审核中";
    else if (status === 2) statusDesc = "发布失败：原创冲突拦截";
    else if (status === 3) statusDesc = "发布失败：常规校验失败";

    const articleId = res.data.article_id;
    const articleUrl = res.data.article_detail?.item?.[0]?.article_url;

    // 若已成功并生成永久文章长效链接，同步保存至数据库
    if (status === 0 && articleUrl) {
      await prisma.article.updateMany({
        where: { accountId: account.id, mediaId: articleId },
        data: {
          wechatUrl: articleUrl,
        },
      });
    }

    return {
      success: true,
      publish_id,
      publish_status: status,
      status_desc: statusDesc,
      article_id: articleId,
      article_url: articleUrl,
    };
  }

  /**
   * 8. update_account / rename_account — 修改公众号显示名称与配置
   */
  public async updateAccount(params: {
    appid: string;
    name?: string;
    appsecret?: string;
    originalId?: string;
    accountType?: string;
  }): Promise<{
    success: boolean;
    appid: string;
    name: string;
    message: string;
  }> {
    const { appid, name, appsecret, originalId, accountType } = params;
    const account = await this.getAccount(appid);

    const updated = await prisma.wechatAccount.update({
      where: { id: account.id },
      data: {
        ...(name && { name: name.trim() }),
        ...(appsecret && { appsecret: appsecret.trim() }),
        ...(originalId !== undefined && { originalId: originalId.trim() }),
        ...(accountType && { accountType }),
        updatedAt: new Date(),
      },
    });

    return {
      success: true,
      appid: updated.appid,
      name: updated.name,
      message: `公众号信息已更新，当前名称为: 【${updated.name}】`,
    };
  }
}
