/**
 * 文件职责：提供纯前端与服务端通用的实时预览 HTML 安全清洗工具，
 * 在编辑器实时预览渲染前剔除 script/iframe/事件属性与危险协议，防范 DOM XSS。
 */

/** 需要整块移除内容与标签的高危 HTML 元素列表 */
const DANGEROUS_BLOCK_TAGS = [
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "template",
  "noscript",
];

/** 需要移除的单标签或容器标签列表 */
const DANGEROUS_SINGLE_TAGS = ["input", "button", "textarea", "select", "meta", "link", "base"];

/**
 * 清洗用于编辑器右侧实时预览的 HTML 字符串，防止用户输入或历史草稿中的恶意脚本在后台执行。
 * 保留安全排版标签与合法图片（http/https、站内 /api/uploads/、/uploads/ 及常见图片 Base64）。
 * @param rawHtml 原始 HTML 正文字符串
 * @returns 经 XSS 净化后可供预览的安全 HTML
 */
export function sanitizePreviewHtml(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== "string") {
    return "";
  }

  let cleaned = rawHtml;

  // 1. 移除成对高危标签及其内部全部内容
  for (const tag of DANGEROUS_BLOCK_TAGS) {
    const blockRegex = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi");
    const openOnlyRegex = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    cleaned = cleaned.replace(blockRegex, "").replace(openOnlyRegex, "");
  }

  // 2. 移除孤立高危单标签
  for (const tag of DANGEROUS_SINGLE_TAGS) {
    const singleRegex = new RegExp(`<\\/?${tag}\\b[^>]*\\/?>`, "gi");
    cleaned = cleaned.replace(singleRegex, "");
  }

  // 3. 移除所有内联事件处理器属性（onerror / onclick / onload 等）
  cleaned = cleaned.replace(
    /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    ""
  );

  // 4. 移除 href / src / xlink:href 中的 javascript: / vbscript: / 非图片 data: 协议
  cleaned = cleaned.replace(
    /\s+(href|src|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (match, attrName: string, dq?: string, sq?: string, bare?: string) => {
      const value = (dq ?? sq ?? bare ?? "").trim();
      const normalized = value.replace(/[\u0000-\u0020]+/g, "").toLowerCase();

      if (
        normalized.startsWith("javascript:") ||
        normalized.startsWith("vbscript:") ||
        (normalized.startsWith("data:") &&
          !/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(normalized))
      ) {
        return "";
      }

      // 将旧逻辑路径 /uploads/<name> 在预览中映射为受鉴权预览端点 /api/uploads/<name>
      if (attrName.toLowerCase() === "src" && value.startsWith("/uploads/")) {
        const mapped = `/api${value}`;
        return ` src="${mapped}"`;
      }

      return match;
    }
  );

  // 5. 清除 style 属性中的 expression() / javascript: / @import 注入
  cleaned = cleaned.replace(
    /\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (match, dq?: string, sq?: string) => {
      const styleVal = dq ?? sq ?? "";
      if (/expression\s*\(|javascript\s*:|vbscript\s*:|@import/i.test(styleVal)) {
        return "";
      }
      return match;
    }
  );

  return cleaned;
}
