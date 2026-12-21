/**
 * 文件职责：微信公众号草稿箱与已发布图文全量分页同步接口（POST /api/accounts/[id]/sync），
 * 执行纵深鉴权，采用 (accountId, mediaId, articleIndex) 去重键避免改标题产生脏数据，
 * 过滤微信防盗链 qpic.cn 封面，并向前端真实透出阶段性同步错误。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { WechatClient } from "@/lib/wechat/client";

/** 微信 batchget 单页最大条数 */
const WECHAT_PAGE_SIZE = 20;

/** 全量同步分页保护上限（最多拉取 20 页 = 400 组图文，防止死循环与接口超时） */
const MAX_SYNC_PAGES = 20;

/**
 * 同步阶段失败记录结构。
 */
interface SyncStageError {
  /** 失败阶段标识（drafts 表示草稿箱同步，published 表示已发布图文同步） */
  stage: "drafts" | "published";
  /** 面向排查与前端展示的真实错误描述 */
  message: string;
}

/**
 * 保留已有非微信防盗链封面，剔除不可直连的 qpic.cn 外链，防止前端破图。
 * @param existingCover 数据库中已有的封面图地址
 * @returns 允许保留的封面地址或 null
 */
function pickSafeCoverUrl(existingCover?: string | null): string | null {
  if (!existingCover) {
    return null;
  }
  if (existingCover.includes("qpic.cn")) {
    return null;
  }
  return existingCover;
}

/**
 * 同步指定公众号的微信草稿箱与已发布图文列表到本地数据库。
 * @param request HTTP POST 请求
 * @param context 动态路由参数（包含账号 ID）
 * @returns 同步统计结果（含部分失败提示）或 404/502 错误响应
 */
export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const accountId = params.id;
    const account = await prisma.wechatAccount.findUnique({
      where: { id: accountId },
      select: { id: true, name: true },
    });

    if (!account) {
      return NextResponse.json(
        {
          success: false,
          code: "account_not_found",
          message: "公众号未找到",
        },
        { status: 404 }
      );
    }

    const client = new WechatClient(accountId);
    let draftCount = 0;
    let publishedCount = 0;
    const errors: SyncStageError[] = [];

    // 1. 循环分页拉取全量微信草稿箱（受 MAX_SYNC_PAGES 保护）
    try {
      for (let pageIndex = 0; pageIndex < MAX_SYNC_PAGES; pageIndex++) {
        const offset = pageIndex * WECHAT_PAGE_SIZE;
        const draftRes = await client.getDraftList(offset, WECHAT_PAGE_SIZE, 0);
        const items = Array.isArray(draftRes?.item) ? draftRes.item : [];

        for (const it of items) {
          const mediaId = String(it.media_id || "");
          if (!mediaId) continue;
          const updateTime = it.update_time
            ? new Date(it.update_time * 1000)
            : new Date();
          const newsItems = Array.isArray(it.content?.news_item)
            ? it.content.news_item
            : [];

          for (let articleIndex = 0; articleIndex < newsItems.length; articleIndex++) {
            const item = newsItems[articleIndex];
            const articleType =
              item.article_type === "newspic" || item.image_info ? "newspic" : "news";

            // 使用不可变的 (accountId, mediaId, articleIndex) 作为唯一去重键，不再依赖可变标题
            const existing = await prisma.article.findFirst({
              where: {
                accountId,
                mediaId,
                articleIndex,
              },
            });

            if (existing) {
              await prisma.article.update({
                where: { id: existing.id },
                data: {
                  title: item.title || existing.title,
                  author: item.author || null,
                  digest: item.digest || null,
                  contentHtml: item.content || "",
                  contentSourceUrl: item.content_source_url || null,
                  coverImageUrl: pickSafeCoverUrl(existing.coverImageUrl),
                  thumbMediaId: item.thumb_media_id || null,
                  syncStatus:
                    existing.syncStatus === "publishing" ? "publishing" : "pushed",
                  articleType,
                  wechatUrl: item.url || existing.wechatUrl,
                  updatedAt: updateTime,
                },
              });
            } else {
              await prisma.article.create({
                data: {
                  accountId,
                  title: item.title || "未命名草稿",
                  author: item.author || null,
                  digest: item.digest || null,
                  contentHtml: item.content || "",
                  contentSourceUrl: item.content_source_url || null,
                  coverImageUrl: null,
                  thumbMediaId: item.thumb_media_id || null,
                  mediaId,
                  articleIndex,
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

        const totalCount = Number(draftRes?.total_count || 0);
        if (items.length < WECHAT_PAGE_SIZE || offset + items.length >= totalCount) {
          break;
        }
      }
    } catch (draftErr: any) {
      const msg = draftErr?.message || "拉取微信草稿箱失败";
      console.error("[Sync] 同步草稿失败:", msg);
      errors.push({ stage: "drafts", message: msg });
    }

    // 2. 循环分页拉取全量已发布图文（受 MAX_SYNC_PAGES 保护）
    try {
      for (let pageIndex = 0; pageIndex < MAX_SYNC_PAGES; pageIndex++) {
        const offset = pageIndex * WECHAT_PAGE_SIZE;
        const publishRes = await client.getPublishedList(offset, WECHAT_PAGE_SIZE, 0);
        const items = Array.isArray(publishRes?.item) ? publishRes.item : [];

        for (const it of items) {
          const articleId = String(it.article_id || "");
          if (!articleId) continue;
          const publishedTime = it.update_time
            ? new Date(it.update_time * 1000)
            : new Date();
          const newsItems = Array.isArray(it.content?.news_item)
            ? it.content.news_item
            : [];

          for (let articleIndex = 0; articleIndex < newsItems.length; articleIndex++) {
            const item = newsItems[articleIndex];
            const inferredType =
              item.article_type === "newspic" || item.image_info ? "newspic" : "news";

            // 优先匹配已发布 article_id + articleIndex，兼容旧记录 mediaId 匹配
            const existing = await prisma.article.findFirst({
              where: {
                accountId,
                articleIndex,
                OR: [{ publishedArticleId: articleId }, { mediaId: articleId }],
              },
            });

            if (existing) {
              await prisma.article.update({
                where: { id: existing.id },
                data: {
                  title: item.title || existing.title,
                  author: item.author || null,
                  digest: item.digest || null,
                  contentHtml: item.content || "",
                  contentSourceUrl: item.content_source_url || null,
                  // 禁止直接存入微信防盗链 qpic.cn 外链作为封面
                  coverImageUrl: pickSafeCoverUrl(existing.coverImageUrl),
                  thumbMediaId: item.thumb_media_id || existing.thumbMediaId,
                  publishedArticleId: articleId,
                  publishMode: existing.publishMode || "freepublish",
                  articleType:
                    existing.articleType === "newspic" ? "newspic" : inferredType,
                  syncStatus: "published",
                  errorMessage: null,
                  wechatUrl: item.url || existing.wechatUrl,
                  publishedAt: publishedTime,
                },
              });
            } else {
              await prisma.article.create({
                data: {
                  accountId,
                  title: item.title || "未命名已发布文章",
                  author: item.author || null,
                  digest: item.digest || null,
                  contentHtml: item.content || "",
                  contentSourceUrl: item.content_source_url || null,
                  coverImageUrl: null,
                  thumbMediaId: item.thumb_media_id || null,
                  mediaId: articleId,
                  publishedArticleId: articleId,
                  publishMode: "freepublish",
                  articleIndex,
                  articleType: inferredType,
                  syncStatus: "published",
                  wechatUrl: item.url || null,
                  publishedAt: publishedTime,
                },
              });
            }
            publishedCount++;
          }
        }

        const totalCount = Number(publishRes?.total_count || 0);
        if (items.length < WECHAT_PAGE_SIZE || offset + items.length >= totalCount) {
          break;
        }
      }
    } catch (pubErr: any) {
      const msg = pubErr?.message || "拉取微信已发布文章失败";
      console.error("[Sync] 同步已发布文章失败:", msg);
      errors.push({ stage: "published", message: msg });
    }

    // 两个阶段均失败时，绝不静默返回 200 成功
    if (errors.length === 2) {
      return NextResponse.json(
        {
          success: false,
          code: "wechat_sync_failed",
          message: `同步失败：草稿同步错误（${errors[0].message}）；已发布同步错误（${errors[1].message}）`,
          errors,
        },
        { status: 502 }
      );
    }

    // 单个阶段失败时透出部分失败详情，便于前端显式提示用户排查
    if (errors.length === 1) {
      const failedStageLabel = errors[0].stage === "drafts" ? "草稿箱" : "已发布列表";
      return NextResponse.json({
        success: true,
        partial: true,
        message: `部分同步完成：更新了 ${draftCount} 篇草稿、${publishedCount} 篇已发布文章；但${failedStageLabel}同步失败：${errors[0].message}`,
        data: {
          draftCount,
          publishedCount,
          errors,
        },
      });
    }

    return NextResponse.json({
      success: true,
      partial: false,
      message: `同步完成：抓取更新了 ${draftCount} 篇草稿，${publishedCount} 篇已发布文章`,
      data: {
        draftCount,
        publishedCount,
        errors: [],
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "同步微信数据异常",
      },
      { status: 500 }
    );
  }
}
