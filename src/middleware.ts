/**
 * 文件职责：Next.js 全局 Edge 中间件，对管理后台页面与 /api/* 接口执行第一道鉴权拦截。
 * 使用 Edge 兼容的常量时间字节异或校验 Session Cookie 与 API Key，并在生产环境缺失密钥时 fail-fast。
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  COOKIE_NAME,
  getAuthSecret,
  getConfiguredMcpApiKey,
  isProductionEnv,
  verifyApiKeyEdge,
  verifySessionEdge,
} from "@/lib/auth-edge";

/**
 * 拦截所有受保护请求并执行 Session / API Key 鉴权。
 * @param request 进入 Next.js 的请求对象
 * @returns 放行响应、401/500 错误响应或重定向至登录页响应
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 放行静态资源与认证相关公开路由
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

  try {
    // 生产环境强制校验核心密钥配置，缺失时立即 fail-fast
    if (isProductionEnv()) {
      getAuthSecret();
      getConfiguredMcpApiKey();
    }

    // 1. 优先校验 Cookie Session（常量时间 HMAC 比较）
    const token = request.cookies.get(COOKIE_NAME)?.value;
    const isSessionValid = await verifySessionEdge(token);
    if (isSessionValid) {
      return NextResponse.next();
    }

    // 2. API 请求允许携带 Authorization: Bearer <key> 或 X-API-Key 鉴权
    if (pathname.startsWith("/api/")) {
      const authHeader =
        request.headers.get("authorization") || request.headers.get("x-api-key");
      if (verifyApiKeyEdge(authHeader)) {
        return NextResponse.next();
      }

      return NextResponse.json(
        {
          success: false,
          code: "unauthorized",
          message: "未授权：请先登录管理后台或提供有效 API Key",
        },
        { status: 401 }
      );
    }

    // 3. 页面未登录访问统一重定向至 /login，携带相对回跳路径
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/") {
      loginUrl.searchParams.set("from", pathname);
    }
    return NextResponse.redirect(loginUrl);
  } catch (error: any) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        {
          success: false,
          code: "server_misconfigured",
          message: error?.message || "服务端鉴权配置缺失，请检查环境变量",
        },
        { status: 500 }
      );
    }
    return new NextResponse(
      error?.message || "服务端安全配置缺失，请联系管理员检查环境变量",
      { status: 500 }
    );
  }
}

/** 中间件路径匹配规则（排除静态资源） */
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)" ],
};
