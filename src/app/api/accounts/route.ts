/**
 * 文件职责：微信公众号列表查询与新增绑定接口（GET/POST /api/accounts），
 * 入口执行纵深鉴权，响应强制通过安全字段白名单序列化脱敏。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { serializeSafeAccount, serializeSafeAccounts } from "@/lib/account-serializer";

/**
 * 获取所有已绑定微信公众号列表（响应已剔除 appsecret / accessToken / refreshToken）。
 * @param request HTTP 请求对象
 * @returns 安全脱敏后的公众号列表响应
 */
export async function GET(request: Request) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const accounts = await prisma.wechatAccount.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: {
            articles: true,
          },
        },
      },
    });

    return NextResponse.json({
      success: true,
      data: serializeSafeAccounts(accounts),
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "获取公众号列表失败",
      },
      { status: 500 }
    );
  }
}

/**
 * 绑定新的微信公众号配置，并在响应中仅返回脱敏后的安全字段。
 * @param request 包含公众号名称、AppID、AppSecret 等字段的 POST 请求
 * @returns 创建后的脱敏公众号对象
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

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const appid = typeof body.appid === "string" ? body.appid.trim() : "";
    const appsecret = typeof body.appsecret === "string" ? body.appsecret.trim() : "";
    const originalId =
      typeof body.originalId === "string" ? body.originalId.trim() || null : null;
    const accountType = body.accountType === "subscription" ? "subscription" : "service";
    const authType = body.authType === "component" ? "component" : "direct";

    if (!name || !appid) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_argument",
          message: "请提供公众号名称和 AppID",
        },
        { status: 400 }
      );
    }

    if (authType === "direct" && !appsecret) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_argument",
          message: "开发者凭证模式必须提供 AppSecret",
        },
        { status: 400 }
      );
    }

    const existing = await prisma.wechatAccount.findUnique({
      where: { appid },
    });

    if (existing) {
      return NextResponse.json(
        {
          success: false,
          code: "account_already_exists",
          message: "该 AppID 对应的公众号已经存在",
        },
        { status: 409 }
      );
    }

    const account = await prisma.wechatAccount.create({
      data: {
        name,
        appid,
        appsecret: appsecret || null,
        originalId,
        accountType,
        authType,
        authStatus: "active",
      },
    });

    return NextResponse.json(
      {
        success: true,
        data: serializeSafeAccount(account),
      },
      { status: 201 }
    );
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "internal_error",
        message: error?.message || "创建公众号配置失败",
      },
      { status: 500 }
    );
  }
}
