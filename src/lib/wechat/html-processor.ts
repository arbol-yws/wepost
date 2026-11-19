import * as cheerio from "cheerio";
import crypto from "crypto";
import axios from "axios";
import { WechatClient } from "./client";
import { prisma } from "../prisma";

export interface ProcessedArticleResult {
  processedHtml: string;
  thumbMediaId: string;
  coverImageUrl?: string;
}

// 公众号优雅内联样式规则表
const ELEMENT_STYLES: Record<string, string> = {
  p: "font-size: 16px; line-height: 1.75; letter-spacing: 0.5px; color: #333333; margin-bottom: 16px; word-break: break-word;",
  section: "font-size: 16px; line-height: 1.75; color: #333333; margin-bottom: 16px;",
  h1: "font-size: 22px; font-weight: bold; color: #111111; margin-top: 24px; margin-bottom: 16px; border-bottom: 2px solid #07c160; padding-bottom: 8px;",
  h2: "font-size: 19px; font-weight: bold; color: #111111; margin-top: 20px; margin-bottom: 14px; padding-left: 8px; border-left: 4px solid #07c160;",
  h3: "font-size: 17px; font-weight: bold; color: #222222; margin-top: 16px; margin-bottom: 10px;",
  blockquote: "margin: 16px 0; padding: 12px 16px; background: #f7f7f7; border-left: 4px solid #07c160; color: #666666; border-radius: 4px;",
  pre: "font-family: Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 13px; background-color: #282c34; color: #abb2bf; border-radius: 4px; padding: 12px; overflow-x: auto; margin: 16px 0;",
  code: "font-family: Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 14px; background-color: #f3f4f6; color: #eb5757; padding: 2px 6px; border-radius: 3px;",
  img: "max-width: 100% !important; height: auto !important; display: block; margin: 16px auto; border-radius: 4px;",
  ul: "margin: 12px 0 16px 20px; padding-left: 0;",
  ol: "margin: 12px 0 16px 20px; padding-left: 0;",
  li: "margin-bottom: 6px; line-height: 1.6; color: #333333;",
};

/**
 * 辅助函数：根据 URL 计算 MD5
 */
function hashString(str: string): string {
  return crypto.createHash("md5").update(str).digest("hex");
}

/**
 * 辅助函数：下载图片为 Buffer
 */
async function fetchImageBuffer(url: string): Promise<{ buffer: Buffer; mime: string; filename: string }> {
  if (url.startsWith("data:")) {
    const matches = url.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      throw new Error("无效的 base64 图片数据");
    }
    const mime = matches[1];
    const buffer = Buffer.from(matches[2], "base64");
    const ext = mime.split("/")[1] || "png";
    return { buffer, mime, filename: `upload.${ext}` };
  }

  const response = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: 15000,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    },
  });

  const mime = String(response.headers["content-type"] || "image/jpeg");
  const ext = mime.includes("png") ? "png" : mime.includes("gif") ? "gif" : "jpg";
  return {
    buffer: Buffer.from(response.data),
    mime,
    filename: `image_${Date.now()}.${ext}`,
  };
}

/**
 * 将 HTML 中的图片自动上传至微信，并完成样式内联化
 */
export async function processArticleForWechat(
  accountId: string,
  rawHtml: string,
  userCoverUrl?: string,
  userThumbMediaId?: string
): Promise<ProcessedArticleResult> {
  const client = new WechatClient(accountId);
  const $ = cheerio.load(rawHtml, null, false);
  const imgElements = $("img").toArray();

  let firstFoundImageUrl = userCoverUrl;

  // 1. 处理正文所有 <img>
  for (const el of imgElements) {
    const src = $(el).attr("src");
    if (!src) continue;

    // 如果已经是微信 mmbiz 图片，无需转链
    if (src.includes("mmbiz.qpic.cn")) {
      if (!firstFoundImageUrl) firstFoundImageUrl = src;
      continue;
    }

    const urlHash = hashString(src);

    // 检查本地数据库是否曾经转换过此图
    const existingAsset = await prisma.wechatImageAsset.findUnique({
      where: {
        accountId_originUrlHash_assetType: {
          accountId,
          originUrlHash: urlHash,
          assetType: "uploadimg",
        },
      },
    });

    let wechatUrl = "";
    if (existingAsset) {
      wechatUrl = existingAsset.wechatUrl;
    } else {
      try {
        const { buffer, filename } = await fetchImageBuffer(src);
        wechatUrl = await client.uploadContentImage(buffer, filename);

        await prisma.wechatImageAsset.create({
          data: {
            accountId,
            originUrlHash: urlHash,
            originUrl: src.substring(0, 500),
            wechatUrl,
            assetType: "uploadimg",
          },
        });
      } catch (err: any) {
        console.error(`转存图片失败: ${src}`, err.message);
        continue;
      }
    }

    $(el).attr("src", wechatUrl);
    $(el).removeAttr("srcset");
    $(el).removeAttr("loading");

    if (!firstFoundImageUrl) {
      firstFoundImageUrl = src;
    }
  }

  // 2. 处理图文封面 (thumb_media_id)
  let thumbMediaId = userThumbMediaId || "";
  let finalCoverUrl = userCoverUrl || firstFoundImageUrl;

  if (!thumbMediaId && finalCoverUrl) {
    const coverHash = hashString(finalCoverUrl);
    const existingThumb = await prisma.wechatImageAsset.findUnique({
      where: {
        accountId_originUrlHash_assetType: {
          accountId,
          originUrlHash: coverHash,
          assetType: "thumb",
        },
      },
    });

    if (existingThumb && existingThumb.wechatMediaId) {
      thumbMediaId = existingThumb.wechatMediaId;
    } else {
      try {
        const { buffer, filename } = await fetchImageBuffer(finalCoverUrl);
        const uploadRes = await client.uploadThumbMaterial(buffer, filename);
        thumbMediaId = uploadRes.mediaId;

        await prisma.wechatImageAsset.create({
          data: {
            accountId,
            originUrlHash: coverHash,
            originUrl: finalCoverUrl.substring(0, 500),
            wechatUrl: uploadRes.url,
            wechatMediaId: thumbMediaId,
            assetType: "thumb",
          },
        });
      } catch (err: any) {
        console.error(`上传封面素材失败: ${finalCoverUrl}`, err.message);
      }
    }
  }

  if (!thumbMediaId) {
    throw new Error("未能生成微信封面图素材 (thumb_media_id)，请提供有效的封面图片或在文章中包含至少一张图片。");
  }

  // 3. 将常见排版标签内联化样式
  for (const [selector, style] of Object.entries(ELEMENT_STYLES)) {
    $(selector).each((_, element) => {
      const existingStyle = $(element).attr("style") || "";
      $(element).attr("style", `${style} ${existingStyle}`.trim());
    });
  }

  const processedHtml = `<section style="max-width: 677px; margin: 0 auto; box-sizing: border-box;">${$.html()}</section>`;

  return {
    processedHtml,
    thumbMediaId,
    coverImageUrl: finalCoverUrl,
  };
}
