/**
 * 文件职责：管理员登录接口（POST /api/auth/login），
 * 集成按 IP 滑动窗口登录限流、常量时间密码比对与动态 Cookie Secure 策略。
 */
import { NextResponse } from "next/server";
import {
  COOKIE_NAME,
  SESSION_MAX_AGE,
  checkLoginRateLimit,
  extractClientIp,
  resetLoginRateLimit,
  resolveCookieSecure,
  signSession,
  verifyAdminPassword,
} from "@/lib/auth";

/**
 * 处理管理后台登录请求，验证通过后签发 HttpOnly Session Cookie。
 * @param request 包含 `{ password }` JSON 请求体的 POST 请求
 * @returns 登录成功响应或 400/401/429/500 标准错误响应
 */
export async function POST(request: Request) {
  try {
    const clientIp = extractClientIp(request);
    const rateLimit = checkLoginRateLimit(clientIp);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: "rate_limited",
          message: `登录尝试过于频繁，请在 ${rateLimit.retryAfterSeconds} 秒后重试`,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        }
      );
    }

    let body: { password?: unknown };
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

    const password = typeof body.password === "string" ? body.password : "";
    if (!verifyAdminPassword(password)) {
      return NextResponse.json(
        {
          success: false,
          code: "invalid_credentials",
          message: "密码错误，请重新输入",
        },
        { status: 401 }
      );
    }

    // 登录成功后清理该 IP 的窗口计数，避免正常用户后续操作误触限流
    resetLoginRateLimit(clientIp);

    const token = await signSession();
    const response = NextResponse.json({
      success: true,
      message: "登录成功",
    });

    response.cookies.set({
      name: COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: resolveCookieSecure(request),
      sameSite: "lax",
      maxAge: SESSION_MAX_AGE,
      path: "/",
    });

    return response;
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "server_misconfigured",
        message: error?.message || "登录处理失败",
      },
      { status: 500 }
    );
  }
}
