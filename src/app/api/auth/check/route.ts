/**
 * 文件职责：会话态探活接口（GET /api/auth/check），返回当前浏览器是否持有有效管理会话。
 */
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { COOKIE_NAME, verifySession } from "@/lib/auth";

/**
 * 检查当前请求的 Session Cookie 是否有效。
 * @returns 包含 `authenticated` 布尔字段的响应
 */
export async function GET() {
  try {
    const cookieStore = cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    const isAuthenticated = await verifySession(token);

    return NextResponse.json({
      authenticated: isAuthenticated,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        authenticated: false,
        code: "server_misconfigured",
        message: error?.message || "鉴权配置异常",
      },
      { status: 500 }
    );
  }
}
