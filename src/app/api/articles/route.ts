import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const accountId = searchParams.get("accountId");
    const stage = searchParams.get("stage");
    const rawType = searchParams.get("type"); // news | newspic | all | (旧) draft | (旧) freepublish
    const search = searchParams.get("search");
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const pageSize = Math.max(1, Math.min(100, parseInt(searchParams.get("pageSize") || "6", 10)));

    if (!accountId) {
      return NextResponse.json(
        { success: false, message: "缺少 accountId 参数" },
        { status: 400 }
      );
    }

    const where: any = { accountId };

    // 生命周期阶段过滤 (草稿箱 vs 已发布)
    if (stage === "draft" || rawType === "draft") {
      where.syncStatus = { not: "published" };
    } else if (stage === "published" || rawType === "freepublish") {
      where.syncStatus = "published";
    }

    // 内容形态过滤 (文章 news vs 贴图 newspic)
    if (rawType === "news") {
      where.articleType = { in: ["news", "draft"] };
    } else if (rawType === "newspic") {
      where.articleType = "newspic";
    }

    if (search) {
      where.OR = [
        { title: { contains: search } },
        { digest: { contains: search } },
        { author: { contains: search } },
      ];
    }

    const total = await prisma.article.count({ where });
    const totalPages = Math.ceil(total / pageSize);

    const includeContent = searchParams.get("includeContent") === "true";

    const articles = await prisma.article.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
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

    const sanitizedArticles = articles.map((art) => {
      let cover = art.coverImageUrl;
      // 微信 CDN 域名的图片有防盗链拦截限制，不返回给前端以避免破图
      if (cover && (cover.includes("mmbiz.qpic.cn") || cover.includes("qpic.cn"))) {
        cover = null;
      }
      return {
        ...art,
        coverImageUrl: cover,
      };
    });

    return NextResponse.json({
      success: true,
      data: sanitizedArticles,
      pagination: {
        total,
        page,
        pageSize,
        totalPages,
        hasMore: page < totalPages,
      },
    });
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
