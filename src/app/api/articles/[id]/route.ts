/**
 * 文件职责：单篇文章详情读取、更新与删除接口（GET/PUT/DELETE /api/articles/[id]），
 * 执行纵深鉴权与规范的 404/400/500 错误响应。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";

/**
 * 查询单篇文章详情及其所属公众号基础信息。
 * @param request HTTP 请求对象
 * @param context 动态路由参数（包含文章 ID）
 * @returns 文章详情或 404 错误响应
 */
export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const article = await prisma.article.findUnique({
      where: { id: params.id },
      include: {
        account: {
          select: { id: true, name: true, appid: true },
        },
      },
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

    return NextResponse.json({ success: true, data: article });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "获取文章详情失败",
      },
      { status: 500 }
    );
  }
}

/**
 * 更新指定文章草稿的内容、封面及互动开关。
 * @param request HTTP PUT 请求
 * @param context 动态路由参数（包含文章 ID）
 * @returns 更新后的文章对象或 404/400/500 错误响应
 */
export async function PUT(
  request: Request,
  { params }: { params: { id: string } }
) {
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
      title,
      author,
      digest,
      contentHtml,
      coverImageUrl,
      contentSourceUrl,
      needOpenComment,
      onlyFansCanComment,
    } = body;

    const updated = await prisma.article.update({
      where: { id: params.id },
      data: {
        ...(title ? { title: String(title).trim() } : {}),
        ...(author !== undefined ? { author: author ? String(author).trim() : null } : {}),
        ...(digest !== undefined ? { digest: digest ? String(digest).trim() : null } : {}),
        ...(contentHtml ? { contentHtml: String(contentHtml) } : {}),
        ...(coverImageUrl !== undefined ? { coverImageUrl: coverImageUrl || null } : {}),
        ...(contentSourceUrl !== undefined
          ? { contentSourceUrl: contentSourceUrl || null }
          : {}),
        ...(needOpenComment !== undefined
          ? { needOpenComment: Number(needOpenComment) ? 1 : 0 }
          : {}),
        ...(onlyFansCanComment !== undefined
          ? { onlyFansCanComment: Number(onlyFansCanComment) ? 1 : 0 }
          : {}),
      },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error: any) {
    if (error?.code === "P2025") {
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
        code: "internal_error",
        message: error?.message || "更新文章失败",
      },
      { status: 500 }
    );
  }
}

/**
 * 删除指定本地文章记录。
 * @param request HTTP DELETE 请求
 * @param context 动态路由参数（包含文章 ID）
 * @returns 删除成功提示或 404/500 错误响应
 */
export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    await prisma.article.delete({
      where: { id: params.id },
    });

    return NextResponse.json({ success: true, message: "文章已删除" });
  } catch (error: any) {
    if (error?.code === "P2025") {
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
        code: "internal_error",
        message: error?.message || "删除文章失败",
      },
      { status: 500 }
    );
  }
}
