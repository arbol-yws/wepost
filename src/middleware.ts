import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifySession, COOKIE_NAME } from "@/lib/auth";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 放行静态资源与公开路由
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/public") ||
    pathname === "/favicon.ico" ||
    pathname === "/login" ||
    pathname === "/api/auth/login" ||
    pathname === "/api/auth/check" ||
    pathname === "/api/auth/logout"
  ) {
    return NextResponse.next();
  }

  // 1. 优先校验 Cookie Session
  const token = request.cookies.get(COOKIE_NAME)?.value;
  const isSessionValid = await verifySession(token);

  if (isSessionValid) {
    return NextResponse.next();
  }

  // 2. 如果是 API 请求，允许携带 Bearer API Key 鉴权 (供外部 Agent / 上传接口使用)
  if (pathname.startsWith("/api/")) {
    const authHeader = request.headers.get("authorization") || request.headers.get("x-api-key");
    const mcpKey = process.env.MCP_API_KEY || "sk-wepost-secret-key-2026";
    if (authHeader) {
      const cleanKey = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (cleanKey === mcpKey) {
        return NextResponse.next();
      }
    }

    return NextResponse.json(
      { success: false, message: "未授权：请先登录管理后台或提供有效 API Key" },
      { status: 401 }
    );
  }

  // 3. 页面访问未登录，统一重定向至 /login
  const loginUrl = new URL("/login", request.url);
  if (pathname !== "/") {
    loginUrl.searchParams.set("from", pathname);
  }
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    /*
     * 匹配所有路径，除了 _next/static, _next/image, favicon.ico
     */
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
