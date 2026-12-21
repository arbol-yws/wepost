/**
 * 文件职责：单个微信公众号详情查询、配置更新与删除接口（GET/PUT/PATCH/DELETE /api/accounts/[id]），
 * 执行纵深鉴权与安全字段白名单脱敏；修改 AppSecret 时同步清空缓存 AccessToken。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { serializeSafeAccount } from "@/lib/account-serializer";
import { clearTokenRefreshLocks } from "@/lib/wechat/token-manager";

/**
 * 查询单个公众号详情（含最近 10 篇文章，严禁返回任何密钥字段）。
 * @param request HTTP 请求对象
 * @param context 动态路由参数（包含账号 ID）
 * @returns 脱敏后的公众号详情响应
 */
export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const account = await prisma.wechatAccount.findUnique({
      where: { id: params.id },
      include: {
        articles: {
          orderBy: { createdAt: "desc" },
          take: 10,
        },
      },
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

    return NextResponse.json({
      success: true,
      data: serializeSafeAccount(account),
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "获取公众号详情失败",
      },
      { status: 500 }
    );
  }
}

/**
 * 更新公众号配置信息；当传入非空 appsecret 时同步清空旧的 accessToken 与过期时间。
 * 留空 appsecret 表示保留原密钥不做修改。
 * @param request HTTP 请求对象
 * @param context 动态路由参数（包含账号 ID）
 * @returns 更新后的脱敏公众号对象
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

    const name = typeof body.name === "string" ? body.name.trim() : undefined;
    const rawSecret = typeof body.appsecret === "string" ? body.appsecret.trim() : "";
    const hasNewSecret = rawSecret.length > 0;
    const originalId =
      body.originalId === null
        ? null
        : typeof body.originalId === "string"
        ? body.originalId.trim() || null
        : undefined;
    const accountType =
      body.accountType === "service" || body.accountType === "subscription"
        ? body.accountType
        : undefined;

    const existing = await prisma.wechatAccount.findUnique({
      where: { id: params.id },
      select: { id: true, appid: true },
    });

    if (!existing) {
      return NextResponse.json(
        {
          success: false,
          code: "account_not_found",
          message: "公众号未找到",
        },
        { status: 404 }
      );
    }

    const updated = await prisma.wechatAccount.update({
      where: { id: params.id },
      data: {
        ...(name ? { name } : {}),
        ...(hasNewSecret
          ? {
              appsecret: rawSecret,
              accessToken: null,
              tokenExpiresAt: null,
            }
          : {}),
        ...(originalId !== undefined ? { originalId } : {}),
        ...(accountType ? { accountType } : {}),
      },
    });

    // 若密钥变更，同时清理该账号进程内刷新锁避免复用旧凭证的在飞请求
    if (hasNewSecret) {
      clearTokenRefreshLocks(updated.appid);
    }

    return NextResponse.json({
      success: true,
      data: serializeSafeAccount(updated),
    });
  } catch (error: any) {
    if (error?.code === "P2025") {
      return NextResponse.json(
        {
          success: false,
          code: "account_not_found",
          message: "公众号未找到",
        },
        { status: 404 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "更新公众号配置失败",
      },
      { status: 500 }
    );
  }
}

/**
 * 局部更新公众号配置（复用 PUT 处理逻辑）。
 * @param request HTTP 请求对象
 * @param context 动态路由参数
 * @returns 更新后的脱敏公众号对象
 */
export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  return PUT(request, { params });
}

/**
 * 删除指定公众号及其关联草稿、素材缓存与任务记录。
 * @param request HTTP 请求对象
 * @param context 动态路由参数
 * @returns 删除成功提示或 404/500 错误响应
 */
export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const existing = await prisma.wechatAccount.findUnique({
      where: { id: params.id },
      select: { id: true, appid: true },
    });

    if (!existing) {
      return NextResponse.json(
        {
          success: false,
          code: "account_not_found",
          message: "公众号未找到",
        },
        { status: 404 }
      );
    }

    await prisma.wechatAccount.delete({
      where: { id: params.id },
    });

    clearTokenRefreshLocks(existing.appid);

    return NextResponse.json({
      success: true,
      message: "公众号已删除",
    });
  } catch (error: any) {
    if (error?.code === "P2025") {
      return NextResponse.json(
        {
          success: false,
          code: "account_not_found",
          message: "公众号未找到",
        },
        { status: 404 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "删除公众号失败",
      },
      { status: 500 }
    );
  }
}
