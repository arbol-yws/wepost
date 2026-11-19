import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { WechatClient } from "@/lib/wechat/client";
import { processArticleForWechat } from "@/lib/wechat/html-processor";

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const article = await prisma.article.findUnique({
      where: { id: params.id },
      include: { account: true },
    });

    if (!article) {
      return NextResponse.json(
        { success: false, message: "文章未找到" },
        { status: 404 }
      );
    }

    // 记录任务表状态
    const task = await prisma.publishTask.create({
      data: {
        accountId: article.accountId,
        articleId: article.id,
        taskType: "push_draft",
        status: "processing",
      },
    });

    try {
      // 1. 处理富文本图片转存微信 CDN 与样式内嵌
      const { processedHtml, thumbMediaId, coverImageUrl } =
        await processArticleForWechat(
          article.accountId,
          article.contentHtml,
          article.coverImageUrl || undefined,
          article.thumbMediaId || undefined
        );

      // 2. 调用微信 draft/add 接口推送至草稿箱
      const client = new WechatClient(article.accountId);
      const mediaId = await client.addDraft([
        {
          title: article.title,
          author: article.author || undefined,
          digest: article.digest || undefined,
          content: processedHtml,
          content_source_url: article.contentSourceUrl || undefined,
          thumb_media_id: thumbMediaId,
          need_open_comment: article.needOpenComment,
          only_fans_can_comment: article.onlyFansCanComment,
        },
      ]);

      // 3. 更新数据库文章状态
      const updatedArticle = await prisma.article.update({
        where: { id: article.id },
        data: {
          mediaId,
          thumbMediaId,
          coverImageUrl: coverImageUrl || article.coverImageUrl,
          contentWechat: processedHtml,
          syncStatus: "pushed",
          articleType: "draft",
          errorMessage: null,
        },
      });

      // 4. 更新任务状态
      await prisma.publishTask.update({
        where: { id: task.id },
        data: {
          status: "success",
          resultPayload: JSON.stringify({ mediaId }),
        },
      });

      return NextResponse.json({
        success: true,
        message: "已成功推送到微信公众号草稿箱！",
        data: {
          mediaId,
          article: updatedArticle,
        },
      });
    } catch (pushError: any) {
      // 记录错误并更新
      await prisma.article.update({
        where: { id: article.id },
        data: {
          syncStatus: "failed",
          errorMessage: pushError.message,
        },
      });

      await prisma.publishTask.update({
        where: { id: task.id },
        data: {
          status: "failed",
          resultPayload: JSON.stringify({ error: pushError.message }),
        },
      });

      throw pushError;
    }
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        message: `推送到草稿箱失败: ${error.message}`,
      },
      { status: 500 }
    );
  }
}
