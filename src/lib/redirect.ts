/**
 * 文件职责：提供安全跳转路径校验工具，供客户端登录页与服务端复用，
 * 拦截开放重定向（Open Redirect）漏洞。
 */

/**
 * 校验并清洗登录后回跳路径，仅允许站内以单斜杠开头的相对路径。
 * 拒绝 `//evil.com`、`https://...`、反斜杠及控制字符，不合法时统一回退为 `"/"`。
 * @param rawPath 查询参数传入的原始回跳地址
 * @returns 安全的站内相对路径
 */
export function sanitizeRedirectPath(rawPath?: string | null): string {
  if (!rawPath || typeof rawPath !== "string") {
    return "/";
  }

  // 禁止任何 ASCII 控制字符或反斜杠，避免浏览器路径解析歧义
  if (/[\x00-\x1f\x7f\\]/.test(rawPath)) {
    return "/";
  }

  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return "/";
  }

  return rawPath;
}
