/**
 * 文件职责：提供 Node.js 服务端统一鉴权能力，包括基于 crypto.timingSafeEqual 的常量时间比较、
 * 生产环境密钥 fail-fast 校验、API Route Handler 纵深鉴权 requireAuth、Cookie Secure 动态判定与登录滑动窗口限流。
 */
import crypto from "crypto";
import { NextResponse } from "next/server";
import {
  COOKIE_NAME,
  SESSION_MAX_AGE,
  getAuthSecret,
  getConfiguredMcpApiKey,
  getOptionalMcpApiKey,
  isProductionEnv,
} from "./auth-edge";
import { verifyApiKey as verifyUnifiedApiKey } from "./api-key";

export { COOKIE_NAME, SESSION_MAX_AGE, getAuthSecret, getOptionalMcpApiKey, isProductionEnv };

/** 非生产开发环境的临时管理员密码（严禁用于生产环境） */
const DEV_FALLBACK_ADMIN_PASSWORD = "wepost-dev-local-password";

/** 登录限流默认时间窗口（单位：毫秒，默认 60 秒） */
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;

/** 登录限流默认窗口内最大尝试次数 */
const DEFAULT_RATE_LIMIT_MAX_ATTEMPTS = 5;

/** 登录限流内存记录最大保留 IP 数，防止异常流量导致内存无限增长 */
const MAX_TRACKED_IPS = 10_000;

/**
 * 登录滑动窗口限流检查结果。
 */
export interface LoginRateLimitResult {
  /** 本次请求是否允许继续处理 */
  allowed: boolean;
  /** 当前时间窗口内剩余可尝试次数 */
  remaining: number;
  /** 触发限流后建议客户端等待的重试秒数 */
  retryAfterSeconds: number;
}

/**
 * 登录滑动窗口限流配置参数。
 */
export interface LoginRateLimitOptions {
  /** 滑动统计时间窗口长度（毫秒） */
  windowMs?: number;
  /** 窗口内允许的最大请求次数 */
  maxAttempts?: number;
  /** 当前时间戳（毫秒），便于单元测试注入固定时间 */
  now?: number;
}

/** 按客户端 IP 维护的登录请求时间戳数组（滑动窗口） */
const loginAttemptStore = new Map<string, number[]>();

/**
 * 获取后台管理密码。
 * 生产环境缺失 ADMIN_PASSWORD 时立即 fail-fast 抛错，禁止回退弱默认密码。
 * @returns 管理员密码字符串
 */
export function getAdminPassword(): string {
  const configured = process.env.ADMIN_PASSWORD?.trim();
  if (configured) {
    return configured;
  }
  if (isProductionEnv()) {
    throw new Error("生产环境缺失必填环境变量 ADMIN_PASSWORD，拒绝提供登录服务");
  }
  return DEV_FALLBACK_ADMIN_PASSWORD;
}

/**
 * 获取 MCP / API 鉴权密钥。
 * 生产环境缺失 MCP_API_KEY 时立即 fail-fast 抛错。
 * @returns MCP API Key 字符串
 */
export function getMcpApiKey(): string {
  return getConfiguredMcpApiKey();
}

/**
 * 基于 Node.js `crypto.timingSafeEqual` 的常量时间字符串比较。
 * 先对双侧做 SHA-256 摘要消除长度侧信道，再执行常量时间比较，并结合原始字节等长校验。
 * @param left 待比较字符串 A
 * @param right 待比较字符串 B
 * @returns 两者完全相等且非空时返回 true
 */
export function constantTimeCompare(left: string, right: string): boolean {
  if (!left || !right) {
    return false;
  }

  const hashA = crypto.createHash("sha256").update(left, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(right, "utf8").digest();
  const digestEqual = crypto.timingSafeEqual(hashA, hashB);

  const bufA = Buffer.from(left, "utf8");
  const bufB = Buffer.from(right, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }

  return digestEqual && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * 使用常量时间比较校验管理员密码。
 * @param providedPassword 用户提交的密码
 * @returns 密码正确返回 true，否则返回 false
 */
export function verifyAdminPassword(providedPassword?: string | null): boolean {
  const expected = getAdminPassword();
  if (!providedPassword || typeof providedPassword !== "string") {
    return false;
  }
  return constantTimeCompare(providedPassword, expected);
}

/**
 * 使用常量时间比较校验服务端 API Key（支持 `Bearer <key>` 格式）。
 * 未配置密钥或提供空密钥时一律返回 false，彻底禁止空密钥放行。
 * @param providedHeader 请求头中的密钥值
 * @returns 校验通过返回 true，否则返回 false
 */
export function verifyApiKey(providedHeader?: string | null): boolean {
  const expected = getMcpApiKey();
  if (!expected || !providedHeader) {
    return false;
  }
  const cleanKey = providedHeader.replace(/^Bearer\s+/i, "").trim();
  if (!cleanKey) {
    return false;
  }
  return constantTimeCompare(cleanKey, expected);
}

/**
 * 计算服务端 HMAC-SHA256 十六进制摘要。
 * @param payload 待签名载荷
 * @param secret HMAC 密钥
 * @returns 小写十六进制签名
 */
function computeHmacHexNode(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

/**
 * 签发后台会话 Token（格式：`timestamp.hmacHex`）。
 * @returns 签名后的 Session Token
 */
export async function signSession(): Promise<string> {
  const timestamp = Date.now().toString();
  const secret = getAuthSecret();
  const hex = computeHmacHexNode(timestamp, secret);
  return `${timestamp}.${hex}`;
}

/**
 * 校验后台会话 Token 的格式、有效期及 HMAC 签名（常量时间比较）。
 * @param token 待校验的 Session Token
 * @returns 合法且未过期返回 true，否则返回 false
 */
export async function verifySession(token?: string | null): Promise<boolean> {
  if (!token) {
    return false;
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return false;
  }

  const [timestampStr, providedHmac] = parts;
  if (!/^\d+$/.test(timestampStr) || !/^[a-f0-9]{64}$/i.test(providedHmac)) {
    return false;
  }

  const timestamp = Number.parseInt(timestampStr, 10);
  if (!Number.isFinite(timestamp)) {
    return false;
  }

  const now = Date.now();
  if (now - timestamp > SESSION_MAX_AGE * 1000 || timestamp > now + 60_000) {
    return false;
  }

  const secret = getAuthSecret();
  const expectedHmac = computeHmacHexNode(timestampStr, secret);
  return constantTimeCompare(providedHmac.toLowerCase(), expectedHmac.toLowerCase());
}

/**
 * 从标准 HTTP Request 的 Cookie 请求头中解析指定名称的 Cookie 值。
 * @param request HTTP 请求对象
 * @param name 目标 Cookie 名称
 * @returns 解析到的 Cookie 值，未找到返回 null
 */
function extractCookieFromRequest(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) {
    return null;
  }

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === name) {
      const rawValue = pair.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return null;
}

/**
 * 仅允许管理后台登录 Session 鉴权的入口（用于 API Key 管理等敏感管理员操作）。
 * 禁止使用 API Key 本身调用管理接口，防止单把泄漏密钥提权签发或吊销其他密钥。
 * @param request 进入 Route Handler 的请求对象
 * @returns 鉴权通过返回 null；否则返回 401/500 错误响应
 */
export async function requireAdminAuth(request: Request): Promise<NextResponse | null> {
  try {
    if (isProductionEnv()) {
      getAuthSecret();
    }

    const sessionToken = extractCookieFromRequest(request, COOKIE_NAME);
    if (sessionToken && (await verifySession(sessionToken))) {
      return null;
    }

    return NextResponse.json(
      {
        success: false,
        code: "admin_auth_required",
        message: "未授权：请先登录管理后台后再管理 API Key",
      },
      { status: 401 }
    );
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "server_misconfigured",
        message: error?.message || "服务端安全配置缺失，请联系管理员检查环境变量",
      },
      { status: 500 }
    );
  }
}

/**
 * 受保护 API Route Handler 入口统一的纵深鉴权函数。
 * 优先校验会话 Cookie，其次通过统一 API Key 鉴权校验数据库 ApiKey 表与兼容环境变量 MCP_API_KEY。
 * @param request 进入 Route Handler 的请求对象
 * @returns 鉴权通过返回 null；鉴权失败或服务端密钥缺失时返回标准错误 NextResponse
 */
export async function requireAuth(request: Request): Promise<NextResponse | null> {
  try {
    // 1. 生产环境优先校验 Session 签名密钥配置，避免核心安全配置缺失被掩盖
    if (isProductionEnv()) {
      getAuthSecret();
    }

    // 2. 优先校验管理后台 Session Cookie
    const sessionToken = extractCookieFromRequest(request, COOKIE_NAME);
    if (sessionToken && (await verifySession(sessionToken))) {
      return null;
    }

    // 3. 其次校验请求头中的 Bearer Token 或 X-API-Key（数据库 ApiKey 优先 + MCP_API_KEY 兼容）
    const authHeader =
      request.headers.get("authorization") || request.headers.get("x-api-key");
    if (authHeader && (await verifyUnifiedApiKey(authHeader))) {
      return null;
    }

    return NextResponse.json(
      {
        success: false,
        code: "unauthorized",
        message: "未授权：请先登录管理后台或提供有效 API Key",
      },
      { status: 401 }
    );
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        code: "server_misconfigured",
        message: error?.message || "服务端安全配置缺失，请联系管理员检查环境变量",
      },
      { status: 500 }
    );
  }
}

/**
 * 根据环境变量 COOKIE_SECURE 或请求协议动态决定 Cookie 的 Secure 标志。
 * - 若显式设置 COOKIE_SECURE=true/false，则严格遵循配置；
 * - 否则检查反向代理头 x-forwarded-proto 或请求 URL 协议是否为 https。
 * @param request 当前 HTTP 请求对象
 * @returns 是否应为 Cookie 开启 Secure 属性
 */
export function resolveCookieSecure(request: Request): boolean {
  const envSetting = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (envSetting === "true") {
    return true;
  }
  if (envSetting === "false") {
    return false;
  }

  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto) {
    return forwardedProto === "https";
  }

  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * 提取客户端真实 IP（优先取 x-forwarded-for 首个地址，其次 x-real-ip）。
 * @param request HTTP 请求对象
 * @returns 客户端 IP 字符串
 */
export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const firstIp = forwarded.split(",")[0]?.trim();
    if (firstIp) {
      return firstIp;
    }
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }
  return "unknown";
}

/**
 * 基于滑动窗口算法检查并记录指定 IP 的登录请求频率。
 * @param ip 客户端 IP 标识
 * @param options 可选限流窗口与次数阈值配置
 * @returns 限流判定结果，超限时 allowed 为 false 并附带 retryAfterSeconds
 */
export function checkLoginRateLimit(
  ip: string,
  options: LoginRateLimitOptions = {}
): LoginRateLimitResult {
  const windowMs = options.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const maxAttempts = options.maxAttempts ?? DEFAULT_RATE_LIMIT_MAX_ATTEMPTS;
  const now = options.now ?? Date.now();
  const windowStart = now - windowMs;

  // 防止异常攻击导致内存 Map 膨胀，触发阈值时清理过期桶
  if (loginAttemptStore.size > MAX_TRACKED_IPS) {
    for (const [key, timestamps] of Array.from(loginAttemptStore.entries())) {
      const active = timestamps.filter((ts) => ts > windowStart);
      if (active.length === 0) {
        loginAttemptStore.delete(key);
      } else {
        loginAttemptStore.set(key, active);
      }
    }
  }

  const existing = loginAttemptStore.get(ip) || [];
  const recent = existing.filter((ts) => ts > windowStart);

  if (recent.length >= maxAttempts) {
    const oldestInWindow = recent[0];
    const retryAfterMs = Math.max(1000, oldestInWindow + windowMs - now);
    loginAttemptStore.set(ip, recent);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  recent.push(now);
  loginAttemptStore.set(ip, recent);
  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - recent.length),
    retryAfterSeconds: 0,
  };
}

/**
 * 清理指定 IP 或全部 IP 的登录限流记录（用于登录成功或单元测试重置）。
 * @param ip 指定清理的客户端 IP；省略则清空全部记录
 */
export function resetLoginRateLimit(ip?: string): void {
  if (ip) {
    loginAttemptStore.delete(ip);
  } else {
    loginAttemptStore.clear();
  }
}
