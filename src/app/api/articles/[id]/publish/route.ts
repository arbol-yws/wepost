import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { WechatClient } from "@/lib/wechat/client";

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const article = await prisma.article.findUnique({
      where: { id: params.id },
    });

    if (!article) {
      return NextResponse.json(
        { success: false, message: "文章未找到" },
        { status: 404 }
      );
    }

    if (!article.mediaId) {
      return NextResponse.json(
        {
          success: false,
          message: "该文章尚未推送到草稿箱，请先推送到草稿箱后再执行正式发布",
        },
        { status: 400 }
      );
    }

    const client = new WechatClient(article.accountId);
    const publishRes = await client.submitPublish(article.mediaId);

    const updated = await prisma.article.update({
      where: { id: article.id },
      data: {
        syncStatus: "published",
        articleType: "freepublish",
        publishedAt: new Date(),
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
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "提交发布失败" },
      { status: 500 }
    );
  }
}
