export const COOKIE_NAME = "wepost_session";
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60; // 7 天有效 (秒)

export function getAdminPassword(): string {
  return process.env.ADMIN_PASSWORD || "wepost2026";
}

function getSecretKey(): string {
  return process.env.AUTH_SECRET || process.env.MCP_API_KEY || "wepost-auth-secret-key-2026";
}

/**
 * 将 ArrayBuffer 转为十六进制字符串
 */
function bufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * 签发 Session Token: timestamp:hmac
 */
export async function signSession(): Promise<string> {
  const timestamp = Date.now().toString();
  const secret = getSecretKey();
  const enc = new TextEncoder();

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(timestamp));
  const hex = bufferToHex(signature);
  return `${timestamp}.${hex}`;
}

/**
 * 校验 Session Token 是否合法且未过期
 */
export async function verifySession(token?: string | null): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const [timestampStr, providedHmac] = parts;
  const timestamp = parseInt(timestampStr, 10);
  if (isNaN(timestamp)) return false;

  const now = Date.now();
  if (now - timestamp > SESSION_MAX_AGE * 1000 || timestamp > now + 60000) {
    return false;
  }

  const secret = getSecretKey();
  const enc = new TextEncoder();

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(timestampStr));
  const expectedHmac = bufferToHex(signature);

  return providedHmac === expectedHmac;
}
