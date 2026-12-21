/**
 * 文件职责：Web 后台文章提交正式发表接口（POST /api/articles/[id]/publish），
 * 执行纵深鉴权，调用微信 freepublish/submit 后持久化 publishId、publishMode="freepublish"、
 * syncStatus="publishing" 并写入 PublishTask 流水，绝不覆盖 articleType（news/newspic）。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { WechatClient } from "@/lib/wechat/client";

/**
 * 提交指定草稿至微信 freepublish 异步审核发表流程。
 * @param request HTTP POST 请求
 * @param context 动态路由参数（包含文章 ID）
 * @returns 提交成功（含 publishId）或 404/409/422/502 错误响应
 */
export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const article = await prisma.article.findUnique({
      where: { id: params.id },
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

    if (!article.mediaId) {
      return NextResponse.json(
        {
          success: false,
          code: "missing_media_id",
          message: "该文章尚未推送到草稿箱，请先推送到草稿箱后再执行正式发布",
        },
        { status: 422 }
      );
    }

    if (article.syncStatus === "publishing" || article.syncStatus === "published") {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_publish_state",
          message:
            article.syncStatus === "published"
              ? "该文章已经发布完成，请勿重复提交"
              : "该文章正在微信审核发布中，请勿重复提交",
        },
        { status: 409 }
      );
    }

    const task = await prisma.publishTask.create({
      data: {
        accountId: article.accountId,
        articleId: article.id,
        taskType: "freepublish",
        status: "processing",
      },
    });

    try {
      const client = new WechatClient(article.accountId);
      const publishRes = await client.submitPublish(article.mediaId);

      // 保持 articleType 不变（news / newspic），仅更新 publishId / publishMode / syncStatus
      const updated = await prisma.article.update({
        where: { id: article.id },
        data: {
          publishId: publishRes.publishId,
          publishMode: "freepublish",
          syncStatus: "publishing",
          errorMessage: null,
        },
      });

      await prisma.publishTask.update({
        where: { id: task.id },
        data: {
          status: "success",
          resultPayload: JSON.stringify({
            publishId: publishRes.publishId,
            publishMode: "freepublish",
          }),
        },
      });

      return NextResponse.json({
        success: true,
        message: "已提交正式发布任务，微信后台正在审核下发",
        data: {
          publishId: publishRes.publishId,
          article: updated,
        },
      });
    } catch (publishErr: any) {
      const errMsg = publishErr?.message || "提交微信发布失败";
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
          code: "wechat_publish_failed",
          message: errMsg,
        },
        { status: 502 }
      );
    }
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "提交发布失败",
      },
      { status: 500 }
    );
  }
}
