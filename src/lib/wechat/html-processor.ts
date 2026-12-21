/**
 * 文件职责：Web 后台侧文章富文本处理器，负责正文 XSS 净化、安全图片下载/本地白名单读取、
 * 微信 CDN 转链与去重缓存、封面永久素材上传以及微信公众号内联样式注入。
 */
import * as cheerio from "cheerio";
import crypto from "crypto";
import { WechatClient } from "./client";
import { prisma } from "../prisma";
import { loadSafeImage } from "../safe-image";
import { applyWechatInlineStyles, sanitizeWechatHtml } from "../../mcp/markdown";

/**
 * 文章微信化处理结果结构。
 */
export interface ProcessedArticleResult {
  /** 已完成图片转链、XSS 净化及样式内联化的最终 HTML */
  processedHtml: string;
  /** 封面永久素材 thumb_media_id */
  thumbMediaId: string;
  /** 最终确定的封面图来源地址 */
  coverImageUrl?: string;
}

/**
 * 文章正文图片处理配置选项。
 */
export interface ProcessArticleOptions {
  /** 是否显式忽略正文图片转链失败（默认 false：任一图片失败立即中止并抛错） */
  ignoreImageErrors?: boolean;
}

/**
 * 计算字符串的 SHA-256 哈希，用于数据库素材去重索引。
 * @param input 原始 URL 或二进制内容
 * @returns 十六进制哈希字符串
 */
function sha256(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

/**
 * 计算旧版 MD5 哈希（兼容历史已入库记录的命中查询）。
 * @param input 原始字符串
 * @returns 十六进制 MD5 哈希
 */
function legacyMd5(input: string): string {
  return crypto.createHash("md5").update(input).digest("hex");
}

/**
 * 根据原始来源 URL 与内容哈希查询并上传单张正文图片，同时双写 urlHash 与 contentHash 缓存。
 * @param client 微信客户端实例
 * @param accountId 账号数据库 ID
 * @param src 图片来源（安全 URL / Base64 / 白名单本地路径）
 * @returns 微信 CDN 图片链接
 */
async function uploadAndCacheContentImage(
  client: WechatClient,
  accountId: string,
  src: string
): Promise<string> {
  const urlHash = sha256(src);
  const oldMd5 = legacyMd5(src);

  // 1. 优先按 urlHash（含兼容历史 MD5）命中数据库缓存，避免重复下载外链
  const cachedByUrl = await prisma.wechatImageAsset.findFirst({
    where: {
      accountId,
      assetType: "uploadimg",
      originUrlHash: { in: [urlHash, oldMd5] },
    },
  });
  if (cachedByUrl) {
    return cachedByUrl.wechatUrl;
  }

  // 2. 通过安全图片模块加载（带 SSRF、目录穿越、10MB 与魔数校验）
  const { buffer, filename } = await loadSafeImage(src);
  const contentHash = sha256(buffer);

  // 3. 按内容哈希检查去重
  const cachedByContent = await prisma.wechatImageAsset.findUnique({
    where: {
      accountId_originUrlHash_assetType: {
        accountId,
        originUrlHash: contentHash,
        assetType: "uploadimg",
      },
    },
  });
  if (cachedByContent) {
    // 同步补写 urlHash 索引，后续同外链直接命中免下载
    if (urlHash !== contentHash) {
      await prisma.wechatImageAsset.upsert({
        where: {
          accountId_originUrlHash_assetType: {
            accountId,
            originUrlHash: urlHash,
            assetType: "uploadimg",
          },
        },
        update: { wechatUrl: cachedByContent.wechatUrl },
        create: {
          accountId,
          originUrlHash: urlHash,
          originUrl: src.substring(0, 500),
          wechatUrl: cachedByContent.wechatUrl,
          assetType: "uploadimg",
        },
      });
    }
    return cachedByContent.wechatUrl;
  }

  // 4. 上传到微信 CDN 并双写 contentHash 与 urlHash 映射
  const wechatUrl = await client.uploadContentImage(buffer, filename);
  const hashesToWrite = urlHash === contentHash ? [contentHash] : [contentHash, urlHash];

  for (const hash of hashesToWrite) {
    await prisma.wechatImageAsset.upsert({
      where: {
        accountId_originUrlHash_assetType: {
          accountId,
          originUrlHash: hash,
          assetType: "uploadimg",
        },
      },
      update: { wechatUrl },
      create: {
        accountId,
        originUrlHash: hash,
        originUrl: src.substring(0, 500),
        wechatUrl,
        assetType: "uploadimg",
      },
    });
  }

  return wechatUrl;
}

/**
 * 上传并缓存单张封面/贴图永久素材，返回 thumb_media_id（支持直接复用已有 media_id）。
 * @param client 微信客户端实例
 * @param accountId 账号数据库 ID
 * @param imageSource 封面图来源（URL / Base64 / 白名单本地路径 / 已有 media_id）
 * @returns 微信永久素材 media_id
 */
export async function uploadAndCacheThumbMaterial(
  client: WechatClient,
  accountId: string,
  imageSource: string
): Promise<string> {
  // 若本身已是微信 media_id，直接复用
  if (
    /^[a-zA-Z0-9_-]{20,80}$/.test(imageSource) &&
    !/\.(jpe?g|png|gif|webp)$/i.test(imageSource)
  ) {
    return imageSource;
  }

  const urlHash = sha256(imageSource);
  const oldMd5 = legacyMd5(imageSource);

  const cachedByUrl = await prisma.wechatImageAsset.findFirst({
    where: {
      accountId,
      assetType: "thumb",
      originUrlHash: { in: [urlHash, oldMd5] },
    },
  });
  if (cachedByUrl?.wechatMediaId) {
    return cachedByUrl.wechatMediaId;
  }

  const { buffer, filename } = await loadSafeImage(imageSource);
  const contentHash = sha256(buffer);

  const cachedByContent = await prisma.wechatImageAsset.findUnique({
    where: {
      accountId_originUrlHash_assetType: {
        accountId,
        originUrlHash: contentHash,
        assetType: "thumb",
      },
    },
  });
  if (cachedByContent?.wechatMediaId) {
    if (urlHash !== contentHash) {
      await prisma.wechatImageAsset.upsert({
        where: {
          accountId_originUrlHash_assetType: {
            accountId,
            originUrlHash: urlHash,
            assetType: "thumb",
          },
        },
        update: {
          wechatMediaId: cachedByContent.wechatMediaId,
          wechatUrl: cachedByContent.wechatUrl,
        },
        create: {
          accountId,
          originUrlHash: urlHash,
          originUrl: imageSource.substring(0, 500),
          wechatUrl: cachedByContent.wechatUrl,
          wechatMediaId: cachedByContent.wechatMediaId,
          assetType: "thumb",
        },
      });
    }
    return cachedByContent.wechatMediaId;
  }

  const uploadRes = await client.uploadThumbMaterial(buffer, filename);
  const hashesToWrite = urlHash === contentHash ? [contentHash] : [contentHash, urlHash];

  for (const hash of hashesToWrite) {
    await prisma.wechatImageAsset.upsert({
      where: {
        accountId_originUrlHash_assetType: {
          accountId,
          originUrlHash: hash,
          assetType: "thumb",
        },
      },
      update: {
        wechatMediaId: uploadRes.mediaId,
        wechatUrl: uploadRes.url,
      },
      create: {
        accountId,
        originUrlHash: hash,
        originUrl: imageSource.substring(0, 500),
        wechatUrl: uploadRes.url,
        wechatMediaId: uploadRes.mediaId,
        assetType: "thumb",
      },
    });
  }

  return uploadRes.mediaId;
}

/**
 * 将文章 HTML 中的图片安全转存至微信 CDN、净化危险标签并完成微信公众号内联样式注入。
 * 默认策略：正文任一图片转链失败时中止并抛出汇总错误，防止外链残留在微信草稿中造成破图。
 * @param accountId 公众号数据库 ID
 * @param rawHtml 原始 HTML 正文
 * @param userCoverUrl 可选用户指定的封面图地址
 * @param userThumbMediaId 可选已有的微信封面素材 media_id
 * @param options 处理选项（如 ignoreImageErrors）
 * @returns 微信化处理结果
 */
export async function processArticleForWechat(
  accountId: string,
  rawHtml: string,
  userCoverUrl?: string,
  userThumbMediaId?: string,
  options: ProcessArticleOptions = {}
): Promise<ProcessedArticleResult> {
  const client = new WechatClient(accountId);
  const sanitizedRawHtml = sanitizeWechatHtml(rawHtml);
  const $ = cheerio.load(sanitizedRawHtml, null, false);
  const imgElements = $("img").toArray();

  let firstFoundImageUrl = userCoverUrl;
  const failedImages: Array<{ src: string; reason: string }> = [];

  // 1. 处理正文所有 <img> 转链
  for (const el of imgElements) {
    const src = $(el).attr("src");
    if (!src) continue;

    if (src.includes("mmbiz.qpic.cn")) {
      if (!firstFoundImageUrl) firstFoundImageUrl = src;
      continue;
    }

    try {
      const wechatUrl = await uploadAndCacheContentImage(client, accountId, src);
      $(el).attr("src", wechatUrl);
      $(el).removeAttr("srcset");
      $(el).removeAttr("loading");

      if (!firstFoundImageUrl) {
        firstFoundImageUrl = src;
      }
    } catch (err: any) {
      const reason = err?.message || String(err);
      failedImages.push({ src, reason });
      console.error(`[HTMLProcessor] 正文图片转链失败: ${src} -> ${reason}`);
    }
  }

  if (failedImages.length > 0 && !options.ignoreImageErrors) {
    const details = failedImages
      .map((item, idx) => `${idx + 1}. ${item.src.slice(0, 120)} (${item.reason})`)
      .join("; ");
    throw new Error(`正文中有 ${failedImages.length} 张图片转链失败，已中止推送：${details}`);
  }

  // 2. 处理图文封面 (thumb_media_id)
  let thumbMediaId = userThumbMediaId || "";
  const finalCoverUrl = userCoverUrl || firstFoundImageUrl;

  if (!thumbMediaId && finalCoverUrl) {
    thumbMediaId = await uploadAndCacheThumbMaterial(client, accountId, finalCoverUrl);
  }

  if (!thumbMediaId) {
    throw new Error(
      "未能生成微信封面图素材 (thumb_media_id)，请提供有效的封面图片或在文章中包含至少一张图片。"
    );
  }

  // 3. 注入微信公众号内联样式
  const processedHtml = applyWechatInlineStyles($.html());

  return {
    processedHtml,
    thumbMediaId,
    coverImageUrl: finalCoverUrl,
  };
}
