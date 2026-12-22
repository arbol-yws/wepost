/**
 * 文件职责：MCP 侧微信公众号核心业务服务，复用共享 AccessToken 管理器（stable_token + 并发锁 + 40001 自动重试）
 * 与安全图片加载模块（防路径穿越/SSRF/超大文件），实现草稿增改查删、贴图延迟上传、乐观锁推送、
 * urlHash/contentHash 双写去重缓存以及完整的发布状态机回写。
 */
import axios from "axios";
import FormData from "form-data";
import * as cheerio from "cheerio";
import { prisma } from "../lib/prisma";
import {
  DEFAULT_IMAGE_TRANSFER_CONCURRENCY,
  transferContentImagesBatch,
  uploadAndCacheThumbAsset,
} from "../lib/wechat/image-pipeline";
import {
  WECHAT_JSON_TIMEOUT_MS,
  WECHAT_UPLOAD_TIMEOUT_MS,
  assertWechatResponseOk,
  clearTokenRefreshLocks,
  executeWithTokenRetry,
  getSharedAccessToken,
  isDraftNotFoundError,
  mapWechatPublishStatus,
} from "../lib/wechat/token-manager";
import { ConfigManager } from "./config";
import { simpleMarkdownToHtml, extractDigest, applyWechatInlineStyles } from "./markdown";

/**
 * MCP 服务对外返回的安全公众号摘要信息。
 */
export interface ConfiguredAccountSummary {
  /** 数据库内部主键 ID（静态配置回退时可能为空） */
  id?: string;
  /** 公众号显示名称 */
  name: string;
  /** 公众号 AppID */
  appid: string;
  /** 公众号类型（service | subscription） */
  accountType: string;
  /** 授权状态（active | expired | disabled） */
  authStatus: string;
  /** 创建时间 */
  createdAt?: Date;
}

/**
 * 读取全局默认作者署名（来自环境变量 DEFAULT_AUTHOR，未设置时返回空字符串）。
 * @returns 默认作者署名字符串
 */
export function getDefaultAuthor(): string {
  return process.env.DEFAULT_AUTHOR?.trim() || "";
}

/**
 * 微信公众号 MCP 核心业务服务单例。
 */
export class WeChatService {
  /** 单例实例 */
  private static instance: WeChatService;
  /** 配置管理器实例 */
  private configManager = ConfigManager.getInstance();

  /** 私有构造函数，强制通过 getInstance 获取实例 */
  private constructor() {}

  /**
   * 获取 WeChatService 单例对象。
   * @returns WeChatService 实例
   */
  public static getInstance(): WeChatService {
    if (!WeChatService.instance) {
      WeChatService.instance = new WeChatService();
    }
    return WeChatService.instance;
  }

  /**
   * 列出系统当前所有已授权/已配置的微信公众号账号（优先从 PostgreSQL 读取，严禁返回密钥）。
   * @returns 安全脱敏后的公众号列表
   */
  public async listConfiguredAccounts(): Promise<ConfiguredAccountSummary[]> {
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
      console.warn("[WeChatService] 查询数据库账号失败:", e?.message);
    }

    return this.configManager.getConfig().accounts.map((a) => ({
      name: a.name || a.appid,
      appid: a.appid,
      accountType: "service",
      authStatus: "active",
    }));
  }

  /**
   * 获取或在 PostgreSQL 中自动注册目标公众号账号。
   * @param appid 公众号 AppID
   * @returns 数据库中的 WechatAccount 记录
   */
  public async getAccount(appid: string) {
    let account = await prisma.wechatAccount.findUnique({
      where: { appid },
    });

    if (!account) {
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
   * 获取或刷新指定公众号的 AccessToken（复用共享 stable_token 管理器与并发锁）。
   * @param appid 公众号 AppID
   * @param forceRefresh 是否强制刷新 Token
   * @returns 有效的 AccessToken
   */
  public async getAccessToken(appid: string, forceRefresh = false): Promise<string> {
    await this.getAccount(appid);
    const conf = this.configManager.getConfig().accounts.find((a) => a.appid === appid);
    return getSharedAccessToken(appid, {
      forceRefresh,
      fallbackSecret: conf?.appsecret,
    });
  }

  /**
   * 执行带 40001/40014/42001 自动强刷 Token 重试 1 次的微信接口调用。
   * @param appid 目标公众号 AppID
   * @param executor 使用 AccessToken 执行实际微信请求的回调
   * @returns 微信请求结果
   */
  private async callWechat<T>(
    appid: string,
    executor: (token: string) => Promise<T>
  ): Promise<T> {
    return executeWithTokenRetry(
      (forceRefresh) => this.getAccessToken(appid, forceRefresh),
      executor
    );
  }

  /**
   * 调用微信底层接口上传单张正文图片二进制到微信 CDN（带 40001 自动重试与 30s 超时）。
   * @param appid 目标公众号 AppID
   * @param buffer 图片二进制数据
   * @param filename 文件名
   * @returns 微信 CDN 图片 URL
   */
  private async uploadRawContentImage(
    appid: string,
    buffer: Buffer,
    filename: string
  ): Promise<string> {
    return this.callWechat(appid, async (token) => {
      const form = new FormData();
      form.append("media", buffer, { filename });
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${token}`,
        form,
        {
          headers: form.getHeaders(),
          timeout: WECHAT_UPLOAD_TIMEOUT_MS,
        }
      );
      assertWechatResponseOk("上传正文图片", res.data);
      if (!res.data.url) {
        throw new Error(`微信未返回图片 URL: ${JSON.stringify(res.data)}`);
      }
      return String(res.data.url);
    });
  }

  /**
   * 上传封面图或贴图永久素材，复用共享 image-pipeline（urlHash + contentHash 双索引去重缓存）。
   * @param appid 目标公众号 AppID
   * @param coverPathOrUrl 图片来源（公网 URL / Base64 / 白名单本地路径 / 已有 media_id）
   * @returns 微信永久素材 media_id
   */
  public async uploadCover(appid: string, coverPathOrUrl: string): Promise<string> {
    const account = await this.getAccount(appid);
    return uploadAndCacheThumbAsset(account.id, coverPathOrUrl, async (buffer, filename) => {
      console.log(
        `[UploadCover] 正在上传微信永久素材, appid=${appid}, filename=${filename}, size=${buffer.length}`
      );
      return this.callWechat(appid, async (token) => {
        const form = new FormData();
        form.append("media", buffer, { filename });
        const res = await axios.post(
          `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${token}&type=image`,
          form,
          {
            headers: form.getHeaders(),
            timeout: WECHAT_UPLOAD_TIMEOUT_MS,
          }
        );
        assertWechatResponseOk("上传封面永久素材", res.data);
        const thumbMediaId = res.data.media_id || res.data.thumb_media_id;
        if (!thumbMediaId) {
          throw new Error(`微信未返回永久素材 media_id: ${JSON.stringify(res.data)}`);
        }
        return {
          mediaId: String(thumbMediaId),
          url: String(res.data.url || ""),
        };
      });
    });
  }

  /**
   * 上传单张图文正文内图片到微信 CDN（复用共享 image-pipeline，支持 urlHash + contentHash 双写缓存）。
   * @param appid 目标公众号 AppID
   * @param imagePathOrUrl 图片来源（公网 URL / Base64 / 白名单本地路径）
   * @returns 微信 CDN 图片 URL
   */
  public async uploadContentImage(appid: string, imagePathOrUrl: string): Promise<string> {
    const account = await this.getAccount(appid);
    const { urlMap, failed } = await transferContentImagesBatch(
      account.id,
      [imagePathOrUrl],
      (buffer, filename) => this.uploadRawContentImage(appid, buffer, filename),
      { concurrency: 1 }
    );
    const resolved = urlMap.get(imagePathOrUrl);
    if (resolved) {
      return resolved;
    }
    throw new Error(failed[0]?.reason || `上传正文图片失败: ${imagePathOrUrl}`);
  }

  /**
   * 处理文章正文 Markdown 渲染、XSS 净化、占位符与 `<img>` 批量有界并发转链以及微信内联样式注入。
   * 通过一次批量 findMany 预查缓存消除 N+1，并以并发度 4 上传未命中图片。
   * 默认策略：正文任一图片转链失败时中止并抛出清晰错误；仅在显式开启 ignoreImageErrors 时跳过。
   * @param appid 公众号 AppID
   * @param rawContent 原始 Markdown 或 HTML 正文
   * @param contentImages 可选占位符对应的图片列表
   * @param ignoreImageErrors 是否显式忽略正文图片转链失败（默认 false）
   * @returns 完成转链与样式内联化的微信 HTML
   */
  public async processArticleBody(
    appid: string,
    rawContent: string,
    contentImages?: string[],
    ignoreImageErrors = false
  ): Promise<string> {
    const account = await this.getAccount(appid);
    let html = simpleMarkdownToHtml(rawContent);

    // 1. 收集所有需要转链的占位符图片与正文 <img> 图片源
    const placeholderHits: Array<{ index: number; src: string }> = [];
    if (contentImages && contentImages.length > 0) {
      for (let i = 0; i < contentImages.length; i++) {
        const placeholder1 = new RegExp(`\\{\\{image_${i + 1}\\}\\}`, "i");
        const placeholder2 = new RegExp(`\\[图片\\s*${i + 1}\\]`, "i");
        if (placeholder1.test(html) || placeholder2.test(html)) {
          placeholderHits.push({ index: i, src: contentImages[i] });
        }
      }
    }

    const $ = cheerio.load(html, null, false);
    const imgEls = $("img").toArray();
    const allSources: string[] = [
      ...placeholderHits.map((p) => p.src),
      ...imgEls
        .map((el) => $(el).attr("src") || "")
        .filter((src) => Boolean(src)),
    ];

    // 2. 通过共享图片管线一次性批量查库并以有界并发（4）执行转链
    const { urlMap, failed } = await transferContentImagesBatch(
      account.id,
      allSources,
      (buffer, filename) => this.uploadRawContentImage(appid, buffer, filename),
      { concurrency: DEFAULT_IMAGE_TRANSFER_CONCURRENCY }
    );

    if (failed.length > 0 && !ignoreImageErrors) {
      const summary = failed
        .map((item, idx) => `${idx + 1}. ${item.src.slice(0, 120)} (${item.reason})`)
        .join("; ");
      throw new Error(
        `正文中有 ${failed.length} 张图片转链失败，已中止操作（如需跳过请传 ignore_image_errors: true）：${summary}`
      );
    }

    // 3. 回填正文 <img> 链接与占位符图片
    for (const el of imgEls) {
      const src = $(el).attr("src");
      if (!src) continue;
      const wechatUrl = urlMap.get(src);
      if (wechatUrl) {
        $(el).attr("src", wechatUrl);
      }
    }

    html = $.html();
    for (const hit of placeholderHits) {
      const wechatUrl = urlMap.get(hit.src);
      if (!wechatUrl) continue;
      const placeholder1 = new RegExp(`\\{\\{image_${hit.index + 1}\\}\\}`, "gi");
      const placeholder2 = new RegExp(`\\[图片\\s*${hit.index + 1}\\]`, "gi");
      html = html.replace(placeholder1, `<img src="${wechatUrl}" />`);
      html = html.replace(placeholder2, `<img src="${wechatUrl}" />`);
    }

    return applyWechatInlineStyles(html);
  }

  /**
   * 1. create_draft — 创建普通图文草稿并持久化至 PostgreSQL（支持 only_local: true 仅存本地）。
   * @param params 创建草稿所需参数
   * @returns 创建结果（含 local_id、可选 media_id）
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
    ignore_image_errors?: boolean;
  }): Promise<{
    success: boolean;
    local_id: string;
    media_id?: string;
    article_id?: string;
    message: string;
    only_local?: boolean;
  }> {
    const {
      appid,
      title,
      content,
      cover_image,
      author = getDefaultAuthor(),
      content_images,
      only_local = false,
      ignore_image_errors = false,
    } = params;
    const account = await this.getAccount(appid);
    const digest = params.digest?.trim() || extractDigest(content, 120);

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
        message:
          "草稿已成功保存至本地数据库（待推送状态）。您可在 Web 管理后台预览确认，或调用 push_draft_to_wechat 推送至微信",
      };
    }

    const thumbMediaId = await this.uploadCover(appid, cover_image);
    const processedContent = await this.processArticleBody(
      appid,
      content,
      content_images,
      ignore_image_errors
    );

    const draftData = await this.callWechat(appid, async (token) => {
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
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("创建微信草稿", res.data);
      return res.data;
    });

    const mediaId = String(draftData.media_id);
    const articleId = draftData.item?.[0]?.article_id;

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
   * 1.1 create_newspic_draft — 创建微信公众号图片消息（小绿书/贴图）草稿。
   * 当 only_local: true 时跳过所有微信永久素材上传，仅保存图片源列表并延迟至推送时上传。
   * @param params 创建贴图草稿所需参数
   * @returns 创建结果
   */
  public async createNewspicDraft(params: {
    appid: string;
    title: string;
    content: string;
    images: string[];
    author?: string;
    only_local?: boolean;
  }): Promise<{
    success: boolean;
    local_id: string;
    media_id?: string;
    article_id?: string;
    article_type: string;
    message: string;
    only_local?: boolean;
  }> {
    const {
      appid,
      title,
      content,
      images,
      author = getDefaultAuthor(),
      only_local = false,
    } = params;
    if (!images || !Array.isArray(images) || images.length === 0) {
      throw new Error("小绿书（贴图）消息至少需要提供 1 张图片，上限 20 张");
    }
    if (images.length > 20) {
      throw new Error(`图片数量超过微信限制 (最多20张，当前传入 ${images.length} 张)`);
    }

    const account = await this.getAccount(appid);
    const coverImageUrl = images[0];

    // only_local 模式下严格跳过微信素材上传，延迟至推送时执行
    if (only_local) {
      const article = await prisma.article.create({
        data: {
          accountId: account.id,
          title: title.slice(0, 32),
          author,
          digest: content.slice(0, 120),
          contentHtml: content,
          contentWechat: JSON.stringify({ images, mediaIds: [] }),
          coverImageUrl,
          thumbMediaId: null,
          articleType: "newspic",
          syncStatus: "local",
        },
      });

      return {
        success: true,
        only_local: true,
        local_id: article.id,
        article_type: "newspic",
        message:
          "小绿书（贴图）草稿已成功保存至本地数据库（待推送状态，图片将在推送时上传至微信）。您可在 Web 后台预览确认，或调用 push_draft_to_wechat 推送",
      };
    }

    // 立即推送模式：逐张上传永久素材
    const mediaIds: string[] = [];
    for (let i = 0; i < images.length; i++) {
      console.log(`[Newspic] 正在处理第 ${i + 1}/${images.length} 张图片...`);
      const mediaId = await this.uploadCover(appid, images[i]);
      mediaIds.push(mediaId);
    }

    const thumbMediaId = mediaIds[0];
    console.log("[Newspic] 正在调用微信 draft/add 接口推送图片消息 (newspic)...");
    const draftData = await this.callWechat(appid, async (token) => {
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
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("创建小绿书草稿", res.data);
      return res.data;
    });

    const mediaId = String(draftData.media_id);
    const articleId = draftData.item?.[0]?.article_id;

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
   * 1.2 push_draft_to_wechat — 将本地草稿推送到微信官方草稿箱（支持乐观锁防重、原地更新与 newspic 延迟上传）。
   * @param params 推送参数
   * @returns 推送结果（含 media_id 与 action_mode）
   */
  public async pushDraftToWechat(params: {
    appid: string;
    local_id: string;
    content_images?: string[];
    ignore_image_errors?: boolean;
  }): Promise<{
    success: boolean;
    local_id: string;
    media_id: string;
    article_id?: string;
    action_mode?: "updated" | "created";
    message: string;
  }> {
    const { appid, local_id, content_images, ignore_image_errors = false } = params;
    const account = await this.getAccount(appid);

    // 乐观锁防并发重复推送
    const lockRes = await prisma.article.updateMany({
      where: {
        id: local_id,
        accountId: account.id,
        syncStatus: { not: "pushing" },
      },
      data: {
        syncStatus: "pushing",
        errorMessage: null,
      },
    });

    if (lockRes.count === 0) {
      const existing = await prisma.article.findFirst({
        where: { id: local_id, accountId: account.id },
        select: { id: true, syncStatus: true },
      });
      if (!existing) {
        throw new Error(`找不到指定的本地草稿: local_id=${local_id}, appid=${appid}`);
      }
      throw new Error(`草稿 local_id=${local_id} 正在推送中，请勿并发重复提交`);
    }

    const article = await prisma.article.findFirst({
      where: { id: local_id, accountId: account.id },
    });

    if (!article) {
      throw new Error(`找不到指定的本地草稿: local_id=${local_id}, appid=${appid}`);
    }

    const task = await prisma.publishTask.create({
      data: {
        accountId: account.id,
        articleId: article.id,
        taskType: "push_draft",
        status: "processing",
      },
    });

    try {
      const isNewspic = article.articleType === "newspic";
      let payload: Record<string, any>;
      let nextThumbMediaId = article.thumbMediaId || null;
      let nextContentWechat = article.contentWechat || null;
      let nextDigest = article.digest || null;

      if (isNewspic) {
        let imagesToUpload: string[] = [];
        let cachedMediaIds: string[] = [];
        try {
          const parsed = JSON.parse(article.contentWechat || "{}");
          if (Array.isArray(parsed.images)) imagesToUpload = parsed.images;
          if (Array.isArray(parsed.mediaIds)) cachedMediaIds = parsed.mediaIds;
        } catch {
          // 忽略非 JSON 历史内容
        }

        if (imagesToUpload.length === 0 && article.coverImageUrl) {
          imagesToUpload = [article.coverImageUrl];
        }
        if (imagesToUpload.length === 0) {
          throw new Error("小绿书（贴图）本地草稿缺少图片列表，无法推送");
        }

        const mediaIds: string[] = [];
        for (let i = 0; i < imagesToUpload.length; i++) {
          const id = cachedMediaIds[i] || (await this.uploadCover(appid, imagesToUpload[i]));
          mediaIds.push(id);
        }

        nextThumbMediaId = mediaIds[0];
        nextContentWechat = JSON.stringify({ images: imagesToUpload, mediaIds });
        nextDigest = (article.digest || article.contentHtml).slice(0, 120);

        payload = {
          article_type: "newspic",
          title: article.title.slice(0, 32),
          author: article.author || getDefaultAuthor(),
          digest: nextDigest,
          content: article.contentHtml,
          image_info: {
            image_list: mediaIds.map((id) => ({ image_media_id: id })),
          },
          need_open_comment: article.needOpenComment ?? 1,
          only_fans_can_comment: article.onlyFansCanComment ?? 0,
        };
      } else {
        if (!article.coverImageUrl && !article.thumbMediaId) {
          throw new Error("该本地草稿缺少封面图 coverImageUrl，无法推送到微信");
        }

        const thumbMediaId =
          article.thumbMediaId || (await this.uploadCover(appid, article.coverImageUrl!));
        const processedContent = await this.processArticleBody(
          appid,
          article.contentHtml,
          content_images,
          ignore_image_errors
        );
        nextDigest = article.digest || extractDigest(article.contentHtml, 120);
        nextThumbMediaId = thumbMediaId;
        nextContentWechat = processedContent;

        payload = {
          title: article.title,
          author: article.author || getDefaultAuthor(),
          digest: nextDigest,
          content: processedContent,
          thumb_media_id: thumbMediaId,
          need_open_comment: article.needOpenComment ?? 1,
          only_fans_can_comment: article.onlyFansCanComment ?? 0,
        };
      }

      // 已有 mediaId 优先走 draft/update，仅草稿不存在类错误码时降级新建
      let mediaId = article.mediaId || "";
      let articleId: string | undefined;
      let actionMode: "updated" | "created" = "created";

      if (mediaId) {
        try {
          await this.callWechat(appid, async (token) => {
            const res = await axios.post(
              `https://api.weixin.qq.com/cgi-bin/draft/update?access_token=${token}`,
              {
                media_id: mediaId,
                index: article.articleIndex || 0,
                articles: payload,
              },
              { timeout: WECHAT_JSON_TIMEOUT_MS }
            );
            assertWechatResponseOk("更新微信草稿", res.data);
          });
          actionMode = "updated";
        } catch (updateErr) {
          if (isDraftNotFoundError(updateErr)) {
            const addRes = await this.callWechat(appid, async (token) => {
              const res = await axios.post(
                `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
                { articles: [payload] },
                { timeout: WECHAT_JSON_TIMEOUT_MS }
              );
              assertWechatResponseOk("降级新建微信草稿", res.data);
              return res.data;
            });
            mediaId = String(addRes.media_id);
            articleId = addRes.item?.[0]?.article_id;
            actionMode = "created";
          } else {
            throw updateErr;
          }
        }
      } else {
        const addRes = await this.callWechat(appid, async (token) => {
          const res = await axios.post(
            `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
            { articles: [payload] },
            { timeout: WECHAT_JSON_TIMEOUT_MS }
          );
          assertWechatResponseOk("推送草稿到微信", res.data);
          return res.data;
        });
        mediaId = String(addRes.media_id);
        articleId = addRes.item?.[0]?.article_id;
        actionMode = "created";
      }

      await prisma.article.update({
        where: { id: article.id },
        data: {
          mediaId,
          thumbMediaId: nextThumbMediaId,
          contentWechat: nextContentWechat,
          digest: nextDigest,
          articleType: isNewspic ? "newspic" : "news",
          syncStatus: "pushed",
          errorMessage: null,
          updatedAt: new Date(),
        },
      });

      await prisma.publishTask.update({
        where: { id: task.id },
        data: {
          status: "success",
          resultPayload: JSON.stringify({ mediaId, actionMode }),
        },
      });

      return {
        success: true,
        local_id: article.id,
        media_id: mediaId,
        article_id: articleId,
        action_mode: actionMode,
        message:
          actionMode === "updated"
            ? "草稿已成功原地更新至微信官方草稿箱"
            : "本地草稿已成功推送到微信官方草稿箱",
      };
    } catch (pushErr: any) {
      const errMsg = pushErr?.message || "推送微信草稿失败";
      await prisma.article.update({
        where: { id: article.id },
        data: {
          syncStatus: "failed",
          errorMessage: errMsg,
        },
      });

      await prisma.publishTask.update({
        where: { id: task.id },
        data: {
          status: "failed",
          resultPayload: JSON.stringify({ error: errMsg }),
        },
      });

      throw pushErr;
    }
  }

  /**
   * 2. list_drafts — 列出草稿并按 (accountId, mediaId, articleIndex) 同步更新数据库。
   * @param params 查询参数
   * @returns 微信草稿分页列表
   */
  public async listDrafts(params: { appid: string; offset?: number; count?: number }) {
    const { appid, offset = 0, count = 20 } = params;
    const account = await this.getAccount(appid);

    const data = await this.callWechat(appid, async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/draft/batchget?access_token=${token}`,
        {
          offset,
          count: Math.min(Math.max(1, count), 20),
          no_content: 0,
        },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("获取草稿列表", res.data);
      return res.data;
    });

    const items = Array.isArray(data.item) ? data.item : [];
    const drafts = [];

    for (const it of items) {
      const firstArticle = it.content?.news_item?.[0] || {};
      const mediaId = String(it.media_id || "");
      const articleType =
        firstArticle.article_type === "newspic" || firstArticle.image_info
          ? "newspic"
          : "news";

      const existing = await prisma.article.findFirst({
        where: { accountId: account.id, mediaId, articleIndex: 0 },
      });

      const safeCover =
        existing?.coverImageUrl && !existing.coverImageUrl.includes("qpic.cn")
          ? existing.coverImageUrl
          : null;

      if (existing) {
        await prisma.article.update({
          where: { id: existing.id },
          data: {
            title: firstArticle.title || "未命名草稿",
            author: firstArticle.author || null,
            digest: firstArticle.digest || null,
            coverImageUrl: safeCover,
            thumbMediaId: firstArticle.thumb_media_id || null,
            contentHtml: firstArticle.content || "",
            syncStatus:
              existing.syncStatus === "publishing" ? "publishing" : "pushed",
            articleType,
          },
        });
      } else if (mediaId) {
        await prisma.article.create({
          data: {
            accountId: account.id,
            mediaId,
            articleIndex: 0,
            title: firstArticle.title || "未命名草稿",
            author: firstArticle.author || null,
            digest: firstArticle.digest || null,
            coverImageUrl: null,
            thumbMediaId: firstArticle.thumb_media_id || null,
            contentHtml: firstArticle.content || "",
            syncStatus: "pushed",
            articleType,
          },
        });
      }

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
      total_count: data.total_count || 0,
      item_count: data.item_count || drafts.length,
      drafts,
    };
  }

  /**
   * 2.1 list_published_articles — 增量拉取已发布文章列表（仅列表元数据与永久链接，不拉正文详情）。
   * @param params 分页查询参数
   * @returns 已发布文章列表及永久链接
   */
  public async listPublishedArticles(params: {
    appid: string;
    offset?: number;
    count?: number;
  }) {
    const { appid, offset = 0, count = 20 } = params;
    const account = await this.getAccount(appid);

    const data = await this.callWechat(appid, async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/freepublish/batchget?access_token=${token}`,
        {
          offset,
          count: Math.min(Math.max(1, count), 20),
          no_content: 1,
        },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      if (res.data?.errcode === 48001) {
        throw new Error(
          "微信官方接口权限限制 [48001 api unauthorized]：该公众号为个人主体或未认证账号，微信官方限制发布能力接口 (freepublish) 仅面向企业/组织认证公众号开放。"
        );
      }
      assertWechatResponseOk("获取已发布文章列表", res.data);
      return res.data;
    });

    const items = Array.isArray(data.item) ? data.item : [];
    const publishedList = [];

    for (const it of items) {
      const articleId = String(it.article_id || "");
      if (!articleId) continue;
      const newsItems = Array.isArray(it.content?.news_item)
        ? it.content.news_item
        : it.article_title
        ? [it.article_title]
        : [];
      const firstArticle = newsItems[0] || {};
      const publishedTime = it.update_time ? new Date(it.update_time * 1000) : new Date();
      const inferredType =
        firstArticle.article_type === "newspic" || firstArticle.image_info ? "newspic" : "news";

      const existing = await prisma.article.findFirst({
        where: {
          accountId: account.id,
          articleIndex: 0,
          OR: [{ publishedArticleId: articleId }, { mediaId: articleId }],
        },
      });

      if (existing) {
        if (firstArticle.url && !existing.wechatUrl) {
          await prisma.article.update({
            where: { id: existing.id },
            data: {
              wechatUrl: firstArticle.url,
              publishedArticleId: articleId,
              syncStatus: "published",
            },
          });
        }
      } else {
        await prisma.article.create({
          data: {
            accountId: account.id,
            mediaId: articleId,
            publishedArticleId: articleId,
            publishMode: "freepublish",
            articleIndex: 0,
            title: firstArticle.title || "已发布文章",
            author: firstArticle.author || null,
            digest: firstArticle.digest || null,
            contentHtml: "",
            contentSourceUrl: firstArticle.content_source_url || null,
            coverImageUrl: null,
            thumbMediaId: firstArticle.thumb_media_id || null,
            articleType: inferredType,
            syncStatus: "published",
            wechatUrl: firstArticle.url || null,
            publishedAt: publishedTime,
          },
        });
      }

      publishedList.push({
        article_id: articleId,
        title: firstArticle.title || "已发布文章",
        author: firstArticle.author || undefined,
        digest: firstArticle.digest || undefined,
        url: firstArticle.url || undefined,
        update_time: publishedTime.toISOString(),
      });
    }

    return {
      total_count: data.total_count || 0,
      item_count: data.item_count || publishedList.length,
      articles: publishedList,
    };
  }

  /**
   * 3. get_draft — 读取指定 media_id 的微信草稿详情。
   * @param params 查询参数
   * @returns 草稿标题、正文、封面 ID 及作者摘要
   */
  public async getDraft(params: { appid: string; media_id: string }) {
    const { appid, media_id } = params;
    const data = await this.callWechat(appid, async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/draft/get?access_token=${token}`,
        { media_id },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("读取草稿", res.data);
      return res.data;
    });

    const firstArticle = data.news_item?.[0];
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
   * 4. update_draft — 更新指定草稿并同步回写数据库。
   * @param params 更新草稿所需参数
   * @returns 更新成功结果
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
    ignore_image_errors?: boolean;
  }): Promise<{ success: boolean; media_id: string }> {
    const {
      appid,
      media_id,
      title,
      content,
      cover_image,
      author = getDefaultAuthor(),
      content_images,
      ignore_image_errors = false,
    } = params;
    const account = await this.getAccount(appid);

    const thumbMediaId = await this.uploadCover(appid, cover_image);
    const processedContent = await this.processArticleBody(
      appid,
      content,
      content_images,
      ignore_image_errors
    );
    const digest = params.digest?.trim() || extractDigest(content, 120);

    await this.callWechat(appid, async (token) => {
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
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("更新草稿", res.data);
    });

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
   * 5. delete_draft — 删除微信草稿并同步从数据库移除。
   * @param params 删除参数
   * @returns 删除成功结果
   */
  public async deleteDraft(params: {
    appid: string;
    media_id: string;
  }): Promise<{ success: boolean; media_id: string }> {
    const { appid, media_id } = params;
    const account = await this.getAccount(appid);

    await this.callWechat(appid, async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/draft/delete?access_token=${token}`,
        { media_id },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("删除草稿", res.data);
    });

    await prisma.article.deleteMany({
      where: { accountId: account.id, mediaId: media_id },
    });

    return {
      success: true,
      media_id,
    };
  }

  /**
   * 6. publish_draft — 提交正式发布任务（支持 freepublish 发表与 mass_send 群发两种模式）。
   * 发表模式下持久化 publishId、publishMode="freepublish"、syncStatus="publishing" 并写入 PublishTask，
   * 绝不覆盖既有 articleType（news/newspic）。
   * @param params 发布参数
   * @returns 发布受理结果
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
    let { media_id } = params;
    const { local_id } = params;
    const account = await this.getAccount(appid);

    let article = local_id
      ? await prisma.article.findFirst({
          where: { id: local_id, accountId: account.id },
        })
      : null;

    if (local_id && !article) {
      throw new Error(`找不到指定的本地草稿记录: local_id=${local_id}`);
    }
    if (article && !media_id) {
      media_id = article.mediaId || undefined;
    }

    if (!media_id) {
      if (article) {
        console.log("[Publish] 文章尚未入微信草稿箱，正在自动先推送到草稿箱...");
        const pushRes = await this.pushDraftToWechat({
          appid,
          local_id: article.id,
        });
        media_id = pushRes.media_id;
      } else {
        throw new Error("请提供有效的 media_id 或 local_id");
      }
    }

    // 若仅传 media_id，尝试反查关联的本地 Article 记录以便写入 PublishTask
    if (!article) {
      article = await prisma.article.findFirst({
        where: { accountId: account.id, mediaId: media_id },
      });
    }

    const task = article
      ? await prisma.publishTask.create({
          data: {
            accountId: account.id,
            articleId: article.id,
            taskType: publish_type === "mass_send" ? "mass_send" : "freepublish",
            status: "processing",
          },
        })
      : null;

    try {
      // 模式 A：群发模式（mass_send）
      if (publish_type === "mass_send") {
        console.log("[Publish] 正在执行微信官方【群发消息 (mass_send)】...");
        const data = await this.callWechat(appid, async (token) => {
          const res = await axios.post(
            `https://api.weixin.qq.com/cgi-bin/message/mass/sendall?access_token=${token}`,
            {
              filter: { is_to_all: true },
              mpnews: { media_id },
              msgtype: "mpnews",
              send_ignore_reprint,
            },
            { timeout: WECHAT_JSON_TIMEOUT_MS }
          );
          assertWechatResponseOk("微信群发", res.data);
          return res.data;
        });

        const msgId = data.msg_id;

        await prisma.article.updateMany({
          where: { accountId: account.id, mediaId: media_id },
          data: {
            publishMode: "mass_send",
            syncStatus: "published",
            publishedAt: new Date(),
            errorMessage: null,
            updatedAt: new Date(),
          },
        });

        if (task) {
          await prisma.publishTask.update({
            where: { id: task.id },
            data: {
              status: "success",
              resultPayload: JSON.stringify({ msgId, publishMode: "mass_send" }),
            },
          });
        }

        return {
          success: true,
          publish_type: "mass_send",
          media_id,
          msg_id: msgId,
          message:
            "微信群发任务已成功提交！微信将向全部关注粉丝推送手机消息通知（消耗公众号群发配额）",
        };
      }

      // 模式 B：发表模式（freepublish）——保持 articleType 不变，写入 publishId 与 publishing 状态
      console.log("[Publish] 正在执行微信官方【发表 (freepublish)】...");
      const data = await this.callWechat(appid, async (token) => {
        const res = await axios.post(
          `https://api.weixin.qq.com/cgi-bin/freepublish/submit?access_token=${token}`,
          { media_id },
          { timeout: WECHAT_JSON_TIMEOUT_MS }
        );
        assertWechatResponseOk("微信发表", res.data);
        return res.data;
      });

      const publishId = String(data.publish_id);

      await prisma.article.updateMany({
        where: { accountId: account.id, mediaId: media_id },
        data: {
          publishId,
          publishMode: "freepublish",
          syncStatus: "publishing",
          errorMessage: null,
          updatedAt: new Date(),
        },
      });

      if (task) {
        await prisma.publishTask.update({
          where: { id: task.id },
          data: {
            status: "success",
            resultPayload: JSON.stringify({ publishId, publishMode: "freepublish" }),
          },
        });
      }

      return {
        success: true,
        publish_type: "publish",
        media_id,
        publish_id: publishId,
        message:
          "微信发表任务已成功提交（当前状态 publishing）！可通过 get_publish_status 查询审核与永久链接回写结果",
      };
    } catch (pubErr: any) {
      if (task) {
        await prisma.publishTask.update({
          where: { id: task.id },
          data: {
            status: "failed",
            resultPayload: JSON.stringify({ error: pubErr?.message || String(pubErr) }),
          },
        });
      }
      throw pubErr;
    }
  }

  /**
   * 7. get_publish_status — 查询发表任务审核状态（完整映射状态码 0~6），
   * 按 `where: { accountId: account.id, publishId: publish_id }` 精准回写 wechatUrl、publishedArticleId 与终态。
   * @param params 查询参数（appid、publish_id）
   * @returns 状态查询结果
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

    const data = await this.callWechat(appid, async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/freepublish/get?access_token=${token}`,
        { publish_id },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("查询发表状态", res.data);
      return res.data;
    });

    const status = Number(data.publish_status);
    const mapped = mapWechatPublishStatus(status);
    const articleId = data.article_id ? String(data.article_id) : undefined;
    const articleUrl = data.article_detail?.item?.[0]?.article_url
      ? String(data.article_detail.item[0].article_url)
      : undefined;

    // 统一按 (accountId, publishId) 回写终态与永久链接，修复旧逻辑按 mediaId=articleId 找不到记录的缺陷
    if (mapped.isTerminal) {
      const updateData: Record<string, any> = {
        syncStatus: mapped.syncStatus,
        errorMessage: mapped.errorMessage,
        updatedAt: new Date(),
      };

      if (articleId) {
        updateData.publishedArticleId = articleId;
      }
      if (articleUrl) {
        updateData.wechatUrl = articleUrl;
      }
      if (status === 0) {
        updateData.publishedAt = new Date();
      }

      await prisma.article.updateMany({
        where: {
          accountId: account.id,
          publishId: String(publish_id),
        },
        data: updateData,
      });
    }

    return {
      success: true,
      publish_id: String(publish_id),
      publish_status: status,
      status_desc: mapped.statusDesc,
      article_id: articleId,
      article_url: articleUrl,
    };
  }

  /**
   * 8. update_account / rename_account — 修改公众号显示名称与配置。
   * 修复 originalId: null 触发 .trim() 空指针崩溃；更新 appsecret 时同步清空旧缓存 Token。
   * @param params 更新参数
   * @returns 更新结果
   */
  public async updateAccount(params: {
    appid: string;
    name?: string;
    appsecret?: string;
    originalId?: string | null;
    accountType?: string;
  }): Promise<{
    success: boolean;
    appid: string;
    name: string;
    message: string;
  }> {
    const { appid, name, appsecret, originalId, accountType } = params;
    const account = await this.getAccount(appid);

    const cleanedSecret = typeof appsecret === "string" ? appsecret.trim() : "";
    const hasNewSecret = cleanedSecret.length > 0;
    const normalizedOriginalId =
      originalId === undefined
        ? undefined
        : originalId === null
        ? null
        : String(originalId).trim() || null;

    const updated = await prisma.wechatAccount.update({
      where: { id: account.id },
      data: {
        ...(name && name.trim() ? { name: name.trim() } : {}),
        ...(hasNewSecret
          ? {
              appsecret: cleanedSecret,
              accessToken: null,
              tokenExpiresAt: null,
            }
          : {}),
        ...(normalizedOriginalId !== undefined ? { originalId: normalizedOriginalId } : {}),
        ...(accountType ? { accountType } : {}),
        updatedAt: new Date(),
      },
    });

    if (hasNewSecret) {
      clearTokenRefreshLocks(updated.appid);
    }

    return {
      success: true,
      appid: updated.appid,
      name: updated.name,
      message: `公众号信息已更新，当前名称为: 【${updated.name}】`,
    };
  }
}
