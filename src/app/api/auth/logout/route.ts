/**
 * 文件职责：管理员退出登录接口（POST /api/auth/logout），清除浏览器端 Session Cookie。
 */
import { NextResponse } from "next/server";
import { COOKIE_NAME, resolveCookieSecure } from "@/lib/auth";

/**
 * 处理退出登录请求并立即使会话 Cookie 过期。
 * @param request HTTP 请求对象
 * @returns 退出登录成功响应
 */
export async function POST(request: Request) {
  const response = NextResponse.json({
    success: true,
    message: "已退出登录",
  });

  response.cookies.set({
    name: COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: resolveCookieSecure(request),
    sameSite: "lax",
    expires: new Date(0),
    path: "/",
  });

  return response;
}
