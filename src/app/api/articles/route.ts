import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const accountId = searchParams.get("accountId");
    const articleType = searchParams.get("type"); // draft | freepublish
    const search = searchParams.get("search");

    if (!accountId) {
      return NextResponse.json(
        { success: false, message: "缺少 accountId 参数" },
        { status: 400 }
      );
    }

    const where: any = { accountId };

    if (articleType) {
      where.articleType = articleType;
    }

    if (search) {
      where.OR = [
        { title: { contains: search } },
        { digest: { contains: search } },
        { author: { contains: search } },
      ];
    }

    const includeContent = searchParams.get("includeContent") === "true";

    const articles = await prisma.article.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      select: includeContent
        ? undefined
        : {
            id: true,
            accountId: true,
            title: true,
            author: true,
            digest: true,
            coverImageUrl: true,
            thumbMediaId: true,
            mediaId: true,
            articleType: true,
            syncStatus: true,
            errorMessage: true,
            wechatUrl: true,
            needOpenComment: true,
            onlyFansCanComment: true,
            publishedAt: true,
            createdAt: true,
            updatedAt: true,
          },
    });

    return NextResponse.json({ success: true, data: articles });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "获取文章列表失败" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      accountId,
      title,
      author,
      digest,
      contentHtml,
      coverImageUrl,
      contentSourceUrl,
      needOpenComment = 1,
      onlyFansCanComment = 0,
    } = body;

    if (!accountId || !title || !contentHtml) {
      return NextResponse.json(
        { success: false, message: "缺少必要字段：公众号、标题或正文内容" },
        { status: 400 }
      );
    }

    const article = await prisma.article.create({
      data: {
        accountId,
        title,
        author,
        digest,
        contentHtml,
        coverImageUrl,
        contentSourceUrl,
        needOpenComment,
        onlyFansCanComment,
        articleType: "draft",
        syncStatus: "local",
      },
    });

    return NextResponse.json({ success: true, data: article });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "创建文章草稿失败" },
      { status: 500 }
    );
  }
}
