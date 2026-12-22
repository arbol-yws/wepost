/**
 * 文件职责：提供兼容 Next.js Edge Runtime 的无 Node 内置依赖鉴权原语，
 * 包括常量时间字节比较、Session HMAC 签发校验与 API Key 校验。
 */

/** 会话 Cookie 名称 */
export const COOKIE_NAME = "wepost_session";

/** 会话有效期（单位：秒，默认 7 天） */
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60;

/** 非生产开发环境的临时回退签名密钥（严禁用于生产环境） */
const DEV_FALLBACK_AUTH_SECRET = "wepost-dev-local-auth-secret-not-for-production";

/**
 * 判断当前运行环境是否为生产环境。
 * @returns 当 NODE_ENV === "production" 时返回 true
 */
export function isProductionEnv(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * 获取用于 Session HMAC 签名的密钥。
 * 生产环境缺失 AUTH_SECRET 时立即 fail-fast 抛出异常，禁止回退到弱默认密钥。
 * @returns 签名密钥字符串
 */
export function getAuthSecret(): string {
  const configured = process.env.AUTH_SECRET?.trim();
  if (configured) {
    return configured;
  }
  if (isProductionEnv()) {
    throw new Error("生产环境缺失必填环境变量 AUTH_SECRET，拒绝启动鉴权逻辑");
  }
  return DEV_FALLBACK_AUTH_SECRET;
}

/**
 * 获取可选的环境变量 MCP_API_KEY（未配置时返回空字符串，用于向下兼容静态密钥部署）。
 * 当环境变量未配置时，服务端会依赖数据库 ApiKey 表执行鉴权，均未命中则默认拒绝。
 * @returns API Key 字符串或空字符串
 */
export function getOptionalMcpApiKey(): string {
  return process.env.MCP_API_KEY?.trim() || "";
}

/**
 * 获取配置的服务端 MCP/API 访问密钥（兼容旧调用签名；未配置时返回空字符串，默认拒绝）。
 * @returns API Key 字符串
 */
export function getConfiguredMcpApiKey(): string {
  return getOptionalMcpApiKey();
}

/**
 * 判断请求头是否携带了非空的 API Key 候选值（用于 Edge 中间件决定是否交由 Node Route Handler 查询数据库校验）。
 * @param providedHeader 请求头中的 Authorization 或 X-API-Key 值
 * @returns 包含非空密钥候选值返回 true
 */
export function hasNonEmptyApiKeyHeader(providedHeader?: string | null): boolean {
  if (!providedHeader || typeof providedHeader !== "string") {
    return false;
  }
  const cleanKey = providedHeader.replace(/^Bearer\s+/i, "").trim();
  return cleanKey.length > 0;
}

/**
 * 将 ArrayBuffer 转换为小写十六进制字符串。
 * @param buffer 待转换的二进制缓冲区
 * @returns 十六进制编码字符串
 */
function bufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Edge Runtime 兼容的常量时间字符串比较函数（基于等长字节异或）。
 * 防止通过响应时间差异推断密钥或 HMAC 签名内容。
 * @param left 待比较字符串 A
 * @param right 待比较字符串 B
 * @returns 两者完全一致且非空时返回 true
 */
export function constantTimeEqualEdge(left: string, right: string): boolean {
  if (!left || !right) {
    return false;
  }

  const encoder = new TextEncoder();
  const bytesA = encoder.encode(left);
  const bytesB = encoder.encode(right);

  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;

  for (let i = 0; i < maxLen; i++) {
    const byteA = i < bytesA.length ? bytesA[i] : 0;
    const byteB = i < bytesB.length ? bytesB[i] : 0;
    diff |= byteA ^ byteB;
  }

  return diff === 0;
}

/**
 * 使用 Web Crypto API 计算给定文本的 HMAC-SHA256 十六进制签名。
 * @param payload 待签名原始文本
 * @param secret HMAC 密钥
 * @returns 十六进制签名字符串
 */
async function computeHmacHexEdge(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(payload));
  return bufferToHex(signature);
}

/**
 * Edge 兼容的 Session Token 签发函数（格式：`timestamp.hmacHex`）。
 * @returns 签名后的 Session Token
 */
export async function signSessionEdge(): Promise<string> {
  const timestamp = Date.now().toString();
  const secret = getAuthSecret();
  const hex = await computeHmacHexEdge(timestamp, secret);
  return `${timestamp}.${hex}`;
}

/**
 * Edge 兼容的 Session Token 校验函数，使用常量时间比较防止时序侧信道。
 * @param token 待校验的 Session Token
 * @returns 合法且未过期返回 true，否则返回 false
 */
export async function verifySessionEdge(token?: string | null): Promise<boolean> {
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
  const expectedHmac = await computeHmacHexEdge(timestampStr, secret);
  return constantTimeEqualEdge(providedHmac.toLowerCase(), expectedHmac.toLowerCase());
}

/**
 * Edge 兼容的 API Key 校验函数，禁止空 Key 自动放行。
 * @param providedHeader 请求头中的 Authorization 或 X-API-Key 值
 * @returns 校验通过返回 true，否则返回 false
 */
export function verifyApiKeyEdge(providedHeader?: string | null): boolean {
  const configuredKey = getOptionalMcpApiKey();
  if (!configuredKey || !providedHeader) {
    return false;
  }
  const cleanKey = providedHeader.replace(/^Bearer\s+/i, "").trim();
  if (!cleanKey) {
    return false;
  }
  return constantTimeEqualEdge(cleanKey, configuredKey);
}
