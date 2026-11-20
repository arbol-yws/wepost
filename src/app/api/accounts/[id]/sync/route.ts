import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { WechatClient } from "@/lib/wechat/client";

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const accountId = params.id;
    const client = new WechatClient(accountId);

    let draftCount = 0;
    let publishedCount = 0;

    // 1. 同步草稿箱 (抓取前 20 篇)
    try {
      const draftRes = await client.getDraftList(0, 20, 0);
      if (draftRes.item && Array.isArray(draftRes.item)) {
        for (const it of draftRes.item) {
          const mediaId = it.media_id;
          const updateTime = it.update_time
            ? new Date(it.update_time * 1000)
            : new Date();
          const newsItems = it.content?.news_item || [];

          for (const item of newsItems) {
            const articleType =
              item.article_type === "newspic" || item.image_info
                ? "newspic"
                : "news";

            // 根据 accountId 与 media_id 进行查找与更新
            const existing = await prisma.article.findFirst({
              where: {
                accountId,
                mediaId,
                title: item.title,
              },
            });

            if (existing) {
              await prisma.article.update({
                where: { id: existing.id },
                data: {
                  title: item.title,
                  author: item.author || null,
                  digest: item.digest || null,
                  contentHtml: item.content || "",
                  contentSourceUrl: item.content_source_url || null,
                  // 微信 thumb_url 防盗链无法显示，若原记录有非微信CDN图则保留，否则置空
                  coverImageUrl:
                    existing.coverImageUrl && !existing.coverImageUrl.includes("qpic.cn")
                      ? existing.coverImageUrl
                      : null,
                  thumbMediaId: item.thumb_media_id || null,
                  syncStatus: "pushed",
                  articleType,
                  wechatUrl: item.url || null,
                  updatedAt: updateTime,
                },
              });
            } else {
              await prisma.article.create({
                data: {
                  accountId,
                  title: item.title,
                  author: item.author || null,
                  digest: item.digest || null,
                  contentHtml: item.content || "",
                  contentSourceUrl: item.content_source_url || null,
                  coverImageUrl: null,
                  thumbMediaId: item.thumb_media_id || null,
                  mediaId,
                  articleType,
                  syncStatus: "pushed",
                  wechatUrl: item.url || null,
                  updatedAt: updateTime,
                },
              });
            }
            draftCount++;
          }
        }
      }
    } catch (draftErr: any) {
      console.warn("同步草稿失败:", draftErr.message);
    }

    // 2. 同步已发布文章 (抓取前 20 篇)
    try {
      const publishRes = await client.getPublishedList(0, 20, 0);
      if (publishRes.item && Array.isArray(publishRes.item)) {
        for (const it of publishRes.item) {
          const articleId = it.article_id;
          const publishedTime = it.update_time
            ? new Date(it.update_time * 1000)
            : new Date();
          const newsItems = it.content?.news_item || [];

          for (const item of newsItems) {
            const existing = await prisma.article.findFirst({
              where: {
                accountId,
                mediaId: articleId,
                title: item.title,
              },
            });

            if (existing) {
              await prisma.article.update({
                where: { id: existing.id },
                data: {
                  title: item.title,
                  author: item.author || null,
                  digest: item.digest || null,
                  contentHtml: item.content || "",
                  contentSourceUrl: item.content_source_url || null,
                  coverImageUrl: item.thumb_url || null,
                  thumbMediaId: item.thumb_media_id || null,
                  syncStatus: "published",
                  articleType: "freepublish",
                  wechatUrl: item.url || null,
                  publishedAt: publishedTime,
                },
              });
            } else {
              await prisma.article.create({
                data: {
                  accountId,
                  title: item.title,
                  author: item.author || null,
                  digest: item.digest || null,
                  contentHtml: item.content || "",
                  contentSourceUrl: item.content_source_url || null,
                  coverImageUrl: item.thumb_url || null,
                  thumbMediaId: item.thumb_media_id || null,
                  mediaId: articleId,
                  articleType: "freepublish",
                  syncStatus: "published",
                  wechatUrl: item.url || null,
                  publishedAt: publishedTime,
                },
              });
            }
            publishedCount++;
          }
        }
      }
    } catch (pubErr: any) {
      console.warn("同步已发布文章失败:", pubErr.message);
    }

    return NextResponse.json({
      success: true,
      message: `同步完成：抓取更新了 ${draftCount} 篇草稿，${publishedCount} 篇已发布文章`,
      data: { draftCount, publishedCount },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "同步微信数据异常" },
      { status: 500 }
    );
  }
}
