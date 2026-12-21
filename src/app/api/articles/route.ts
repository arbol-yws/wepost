/**
 * 文件职责：文章/草稿列表分页查询与本地草稿创建接口（GET/POST /api/articles），
 * 执行纵深鉴权、分页参数 NaN 容错与上下界限制、PostgreSQL 大小写不敏感搜索。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { parsePaginationParams } from "@/lib/pagination";

/**
 * 分页查询指定公众号的草稿箱或已发布文章列表。
 * @param request 包含 accountId/stage/type/search/page/pageSize 的 GET 请求
 * @returns 分页文章列表响应或 400/401/500 错误响应
 */
export async function GET(request: Request) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const accountId = searchParams.get("accountId")?.trim();
    const stage = searchParams.get("stage")?.trim();
    const rawType = searchParams.get("type")?.trim(); // news | newspic | all | (旧) draft | (旧) freepublish
    const search = searchParams.get("search")?.trim();
    const { page, pageSize, skip } = parsePaginationParams(
      searchParams.get("page"),
      searchParams.get("pageSize"),
      6,
      100
    );

    if (!accountId) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_argument",
          message: "缺少 accountId 参数",
        },
        { status: 400 }
      );
    }

    const where: any = { accountId };

    // 生命周期阶段过滤（草稿箱 vs 已发布）
    if (stage === "draft" || rawType === "draft") {
      where.syncStatus = { not: "published" };
    } else if (stage === "published" || rawType === "freepublish") {
      where.syncStatus = "published";
    }

    // 内容形态过滤（普通文章 news vs 小绿书贴图 newspic）
    if (rawType === "news") {
      where.articleType = { in: ["news", "draft"] };
    } else if (rawType === "newspic") {
      where.articleType = "newspic";
    }

    // PostgreSQL 大小写不敏感模糊搜索
    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { digest: { contains: search, mode: "insensitive" } },
        { author: { contains: search, mode: "insensitive" } },
      ];
    }

    const total = await prisma.article.count({ where });
    const totalPages = Math.ceil(total / pageSize);
    const includeContent = searchParams.get("includeContent") === "true";

    const articles = await prisma.article.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip,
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
            publishId: true,
            publishedArticleId: true,
            publishMode: true,
            articleIndex: true,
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
      // 过滤微信 CDN 防盗链域名，避免浏览器直接加载出现破图
      if (cover && cover.includes("qpic.cn")) {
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
      {
        success: false,
        code: "internal_error",
        message: error?.message || "获取文章列表失败",
      },
      { status: 500 }
    );
  }
}

/**
 * 创建新的本地文章草稿记录。
 * @param request 包含公众号 ID、标题与正文内容的 POST 请求
 * @returns 新建的本地草稿记录
 */
export async function POST(request: Request) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    let body: Record<string, any>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_json",
          message: "请求体不是合法的 JSON 格式",
        },
        { status: 400 }
      );
    }

    const {
      accountId,
      title,
      author,
      digest,
      contentHtml,
      coverImageUrl,
      contentSourceUrl,
      articleType = "news",
      needOpenComment = 1,
      onlyFansCanComment = 0,
    } = body;

    if (!accountId || !title || !contentHtml) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_argument",
          message: "缺少必要字段：公众号、标题或正文内容",
        },
        { status: 400 }
      );
    }

    const normalizedType = articleType === "newspic" ? "newspic" : "news";

    const article = await prisma.article.create({
      data: {
        accountId,
        title: String(title).trim(),
        author: author ? String(author).trim() : null,
        digest: digest ? String(digest).trim() : null,
        contentHtml: String(contentHtml),
        coverImageUrl: coverImageUrl || null,
        contentSourceUrl: contentSourceUrl || null,
        needOpenComment: Number(needOpenComment) ? 1 : 0,
        onlyFansCanComment: Number(onlyFansCanComment) ? 1 : 0,
        articleType: normalizedType,
        syncStatus: "local",
      },
    });

    return NextResponse.json({ success: true, data: article }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "创建文章草稿失败",
      },
      { status: 500 }
    );
  }
}
