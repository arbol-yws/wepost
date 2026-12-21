/**
 * 文件职责：Web 后台侧文章富文本处理器，复用共享图片有界并发转链管线（image-pipeline）
 * 与统一 XSS 净化/内联样式模块（markdown），完成正文转链、封面永久素材上传与排版输出。
 */
import * as cheerio from "cheerio";
import { WechatClient } from "./client";
import {
  DEFAULT_IMAGE_TRANSFER_CONCURRENCY,
  transferContentImagesBatch,
  uploadAndCacheThumbAsset,
} from "./image-pipeline";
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
  /** 正文图片并发转链上限（默认 4） */
  concurrency?: number;
}

/**
 * 上传并缓存单张封面/贴图永久素材，返回 thumb_media_id（复用共享管线）。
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
  return uploadAndCacheThumbAsset(accountId, imageSource, (buffer, filename) =>
    client.uploadThumbMaterial(buffer, filename)
  );
}

/**
 * 将文章 HTML 中的图片以有界并发方式批量安全转存至微信 CDN、净化危险标签并注入微信内联样式。
 * 默认策略：正文任一图片转链失败时中止并抛出汇总错误，防止外链残留在微信草稿中造成破图。
 * @param accountId 公众号数据库 ID
 * @param rawHtml 原始 HTML 正文
 * @param userCoverUrl 可选用户指定的封面图地址
 * @param userThumbMediaId 可选已有的微信封面素材 media_id
 * @param options 处理选项（ignoreImageErrors / concurrency）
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

  // 1. 提取正文全部图片源并通过共享批量管线执行（1 次批量查库 + 有界并发上传）
  const sources: string[] = [];
  let firstFoundImageUrl = userCoverUrl;

  for (const el of imgElements) {
    const src = $(el).attr("src");
    if (!src) continue;
    if (!firstFoundImageUrl) {
      firstFoundImageUrl = src;
    }
    sources.push(src);
  }

  const { urlMap, failed } = await transferContentImagesBatch(
    accountId,
    sources,
    (buffer, filename) => client.uploadContentImage(buffer, filename),
    { concurrency: options.concurrency ?? DEFAULT_IMAGE_TRANSFER_CONCURRENCY }
  );

  if (failed.length > 0 && !options.ignoreImageErrors) {
    const details = failed
      .map((item, idx) => `${idx + 1}. ${item.src.slice(0, 120)} (${item.reason})`)
      .join("; ");
    throw new Error(`正文中有 ${failed.length} 张图片转链失败，已中止推送：${details}`);
  }

  // 2. 将转链成功的微信 CDN 链接回填至正文 <img>
  for (const el of imgElements) {
    const src = $(el).attr("src");
    if (!src) continue;
    const wechatUrl = urlMap.get(src);
    if (wechatUrl) {
      $(el).attr("src", wechatUrl);
      $(el).removeAttr("srcset");
      $(el).removeAttr("loading");
    }
  }

  // 3. 处理图文封面 (thumb_media_id)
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

  // 4. 注入微信公众号内联样式
  const processedHtml = applyWechatInlineStyles($.html());

  return {
    processedHtml,
    thumbMediaId,
    coverImageUrl: finalCoverUrl,
  };
}
