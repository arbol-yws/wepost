/**
 * 文件职责：Web 后台文章推送至微信公众号草稿箱接口（POST /api/articles/[id]/push），
 * 支持纵深鉴权、数据库乐观锁防并发重复推送、已有 mediaId 原地更新（draft/update，仅草稿失效时降级新建），
 * 并兼容普通图文（news）与小绿书贴图（newspic）且不覆盖既有 articleType。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { WechatClient, WechatDraftPayload } from "@/lib/wechat/client";
import {
  processArticleForWechat,
  uploadAndCacheThumbMaterial,
} from "@/lib/wechat/html-processor";
import { isDraftNotFoundError } from "@/lib/wechat/token-manager";

/**
 * 将本地或已推送草稿同步推送到微信公众号草稿箱。
 * 若记录已存在 mediaId 则优先调用 draft/update 原地更新，仅当微信返回草稿不存在错误码时降级新建。
 * @param request HTTP POST 请求
 * @param context 动态路由参数（包含文章 ID）
 * @returns 推送结果或 404/409/500 标准错误响应
 */
export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    // 1. 乐观锁抢占推送状态，防止并发点击触发同一篇文章重复推送
    const lockResult = await prisma.article.updateMany({
      where: {
        id: params.id,
        syncStatus: { not: "pushing" },
      },
      data: {
        syncStatus: "pushing",
        errorMessage: null,
      },
    });

    if (lockResult.count === 0) {
      const exists = await prisma.article.findUnique({
        where: { id: params.id },
        select: { id: true, syncStatus: true },
      });

      if (!exists) {
        return NextResponse.json(
          {
            success: false,
            code: "article_not_found",
            message: "文章未找到",
          },
          { status: 404 }
        );
      }

      return NextResponse.json(
        {
          success: false,
          code: "push_in_progress",
          message: "该文章正在推送到微信草稿箱，请勿重复提交",
        },
        { status: 409 }
      );
    }

    const article = await prisma.article.findUnique({
      where: { id: params.id },
      include: { account: true },
    });

    if (!article) {
      return NextResponse.json(
        {
          success: false,
          code: "article_not_found",
          message: "文章未找到",
        },
        { status: 404 }
      );
    }

    const task = await prisma.publishTask.create({
      data: {
        accountId: article.accountId,
        articleId: article.id,
        taskType: "push_draft",
        status: "processing",
      },
    });

    try {
      const client = new WechatClient(article.accountId);
      const isNewspic = article.articleType === "newspic";
      const preservedArticleType = isNewspic ? "newspic" : "news";

      let draftPayload: WechatDraftPayload;
      let nextThumbMediaId = article.thumbMediaId || null;
      let nextCoverImageUrl = article.coverImageUrl || null;
      let nextContentWechat = article.contentWechat || null;

      if (isNewspic) {
        // 小绿书/贴图类型：延迟上传缺失的图片永久素材
        let imagesToUpload: string[] = [];
        let cachedMediaIds: string[] = [];
        try {
          const parsed = JSON.parse(article.contentWechat || "{}");
          if (Array.isArray(parsed.images)) imagesToUpload = parsed.images;
          if (Array.isArray(parsed.mediaIds)) cachedMediaIds = parsed.mediaIds;
        } catch {
          // 忽略非 JSON 历史内容，回退使用封面图
        }

        if (imagesToUpload.length === 0 && article.coverImageUrl) {
          imagesToUpload = [article.coverImageUrl];
        }
        if (imagesToUpload.length === 0) {
          throw new Error("小绿书（贴图）草稿缺少可用图片，无法推送到微信");
        }
        if (imagesToUpload.length > 20) {
          throw new Error(`小绿书图片数量超出微信 20 张上限（当前 ${imagesToUpload.length} 张）`);
        }

        const resolvedMediaIds: string[] = [];
        for (let i = 0; i < imagesToUpload.length; i++) {
          const mediaId =
            cachedMediaIds[i] ||
            (await uploadAndCacheThumbMaterial(client, article.accountId, imagesToUpload[i]));
          resolvedMediaIds.push(mediaId);
        }

        nextThumbMediaId = resolvedMediaIds[0];
        nextCoverImageUrl = imagesToUpload[0];
        nextContentWechat = JSON.stringify({
          images: imagesToUpload,
          mediaIds: resolvedMediaIds,
        });

        draftPayload = {
          article_type: "newspic",
          title: article.title.slice(0, 32),
          author: article.author || undefined,
          digest: (article.digest || article.contentHtml).slice(0, 120),
          content: article.contentHtml,
          image_info: {
            image_list: resolvedMediaIds.map((id) => ({ image_media_id: id })),
          },
          need_open_comment: article.needOpenComment,
          only_fans_can_comment: article.onlyFansCanComment,
        };
      } else {
        // 普通图文文章：安全图片转链 + XSS 净化 + 内联样式
        const { processedHtml, thumbMediaId, coverImageUrl } =
          await processArticleForWechat(
            article.accountId,
            article.contentHtml,
            article.coverImageUrl || undefined,
            article.thumbMediaId || undefined
          );

        nextThumbMediaId = thumbMediaId;
        nextCoverImageUrl = coverImageUrl || article.coverImageUrl;
        nextContentWechat = processedHtml;

        draftPayload = {
          title: article.title,
          author: article.author || undefined,
          digest: article.digest || undefined,
          content: processedHtml,
          content_source_url: article.contentSourceUrl || undefined,
          thumb_media_id: thumbMediaId,
          need_open_comment: article.needOpenComment,
          only_fans_can_comment: article.onlyFansCanComment,
        };
      }

      // 2. 已有 mediaId 优先走 draft/update，仅草稿已被删除/失效时降级新建
      let mediaId = article.mediaId || "";
      let actionMode: "updated" | "created" = "created";

      if (mediaId) {
        try {
          await client.updateDraft(mediaId, draftPayload, article.articleIndex || 0);
          actionMode = "updated";
        } catch (updateErr) {
          if (isDraftNotFoundError(updateErr)) {
            mediaId = await client.addDraft([draftPayload]);
            actionMode = "created";
          } else {
            throw updateErr;
          }
        }
      } else {
        mediaId = await client.addDraft([draftPayload]);
        actionMode = "created";
      }

      // 3. 回写文章推送成功状态（保持 articleType 为 news 或 newspic，不强制改回 draft）
      const updatedArticle = await prisma.article.update({
        where: { id: article.id },
        data: {
          mediaId,
          thumbMediaId: nextThumbMediaId,
          coverImageUrl: nextCoverImageUrl,
          contentWechat: nextContentWechat,
          syncStatus: "pushed",
          articleType: preservedArticleType,
          errorMessage: null,
        },
      });

      await prisma.publishTask.update({
        where: { id: task.id },
        data: {
          status: "success",
          resultPayload: JSON.stringify({ mediaId, actionMode }),
        },
      });

      return NextResponse.json({
        success: true,
        message:
          actionMode === "updated"
            ? "已成功更新微信公众号草稿箱内容！"
            : "已成功推送到微信公众号草稿箱！",
        data: {
          mediaId,
          actionMode,
          article: updatedArticle,
        },
      });
    } catch (pushError: any) {
      const errMsg = pushError?.message || "推送微信草稿异常";
      // 回滚 pushing 状态为 failed 并记录错误原因，绝不残留卡死状态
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

      return NextResponse.json(
        {
          success: false,
          code: "wechat_push_failed",
          message: `推送到草稿箱失败: ${errMsg}`,
        },
        { status: 502 }
      );
    }
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: `推送到草稿箱失败: ${error?.message || "内部处理异常"}`,
      },
      { status: 500 }
    );
  }
}
