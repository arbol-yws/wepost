/**
 * 文件职责：提供基于 marked 与 sanitize-html 的安全 Markdown 转 HTML、HTML XSS 净化、
 * 摘要自动提取及微信公众号内联样式注入能力。
 */
import * as cheerio from "cheerio";
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

/** 微信公众号正文默认内联样式映射表 */
const DEFAULT_STYLES: Record<string, string> = {
  p: "font-size: 16px; line-height: 1.75; letter-spacing: 0.5px; color: #333333; margin-bottom: 16px; word-break: break-word;",
  section: "font-size: 16px; line-height: 1.75; color: #333333; margin-bottom: 16px;",
  h1: "font-size: 22px; font-weight: bold; color: #111111; margin-top: 24px; margin-bottom: 16px; border-bottom: 2px solid #07c160; padding-bottom: 8px;",
  h2: "font-size: 19px; font-weight: bold; color: #111111; margin-top: 20px; margin-bottom: 14px; padding-left: 8px; border-left: 4px solid #07c160;",
  h3: "font-size: 17px; font-weight: bold; color: #222222; margin-top: 16px; margin-bottom: 10px;",
  blockquote:
    "margin: 16px 0; padding: 12px 16px; background: #f7f7f7; border-left: 4px solid #07c160; color: #666666; border-radius: 4px;",
  pre: "font-family: Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 13px; background-color: #282c34; color: #abb2bf; border-radius: 4px; padding: 12px; overflow-x: auto; margin: 16px 0;",
  code: "font-family: Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 14px; background-color: #f3f4f6; color: #eb5757; padding: 2px 6px; border-radius: 3px;",
  img: "max-width: 100% !important; height: auto !important; display: block; margin: 16px auto; border-radius: 4px;",
  ul: "margin: 12px 0 16px 20px; padding-left: 0;",
  ol: "margin: 12px 0 16px 20px; padding-left: 0;",
  li: "margin-bottom: 6px; line-height: 1.6; color: #333333;",
};

/** sanitize-html 安全白名单配置：剔除 script/iframe/on* 事件与危险协议 */
const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "p",
    "section",
    "div",
    "span",
    "br",
    "hr",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "del",
    "blockquote",
    "pre",
    "code",
    "ul",
    "ol",
    "li",
    "a",
    "img",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "figure",
    "figcaption",
    "sup",
    "sub",
  ],
  allowedAttributes: {
    "*": ["style", "class"],
    a: ["href", "title", "target", "rel", "style", "class"],
    img: ["src", "alt", "title", "width", "height", "style", "class"],
    th: ["colspan", "rowspan", "align", "style", "class"],
    td: ["colspan", "rowspan", "align", "style", "class"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: {
    // 图片允许合法 data:image/*（后续转链模块会二次校验魔数），拒绝 data:text/html 等危险协议
    img: ["http", "https", "data"],
  },
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  // 显式拦截包含 javascript:/expression()/url(javascript:) 的危险内联样式值
  transformTags: {
    img: (tagName, attribs) => {
      if (attribs.src && /^data:/i.test(attribs.src) && !/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(attribs.src)) {
        delete attribs.src;
      }
      return { tagName, attribs };
    },
  },
};

/**
 * 判断输入正文是否为纯 HTML 片段（排除围栏代码块或行内代码中的 HTML 示例标签）。
 * 解决旧正则解析器遇到代码块内含 `<div>` / `<p>` 时误判为 HTML 导致整篇跳过 Markdown 渲染的缺陷。
 * @param input 原始输入文本
 * @returns 若判定为已排版的 HTML 正文返回 true，否则按 Markdown 解析
 */
function isStandaloneHtmlDocument(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) {
    return false;
  }

  // 若包含 Markdown 围栏代码块，直接交由 marked 解析（marked 也能兼容内联 HTML）
  if (/^```|```/m.test(trimmed)) {
    return false;
  }

  // 剔除行内反引号代码段后再检测顶层是否以块级 HTML 标签开头
  const withoutInlineCode = trimmed.replace(/`[^`]*`/g, "");

  // 含常见 Markdown 块语法特征（标题、引用、无序列表、图片语法）时走 Markdown 解析
  if (/^(#{1,6}\s+|>\s+|[-*+]\s+|!\[[^\]]*\]\()/m.test(withoutInlineCode)) {
    return false;
  }

  return /^<(p|div|section|article|h[1-6]|ul|ol|table|blockquote|figure)(\s|>)/i.test(
    withoutInlineCode
  );
}

/**
 * 对 HTML 字符串执行 XSS 安全净化，移除 script、iframe、on* 事件属性与危险协议链接。
 * @param html 待净化的原始 HTML
 * @returns 净化后的安全 HTML
 */
export function sanitizeWechatHtml(html: string): string {
  const cleaned = sanitizeHtml(html, SANITIZE_OPTIONS);
  // 对内联 style 属性再做一次危险表达式清理（expression / javascript:）
  const $ = cheerio.load(cleaned, null, false);
  $("[style]").each((_, el) => {
    const rawStyle = $(el).attr("style") || "";
    if (/expression\s*\(|javascript\s*:|vbscript\s*:|@import/i.test(rawStyle)) {
      $(el).removeAttr("style");
    }
  });
  return $.html();
}

/**
 * 使用 marked 将 Markdown 安全渲染为 HTML，并统一通过 sanitize-html 净化危险标签与属性。
 * 若输入本身为纯 HTML 文档片段则直接做安全净化后返回。
 * @param md Markdown 或 HTML 正文内容
 * @returns 净化后的安全 HTML
 */
export function simpleMarkdownToHtml(md: string): string {
  if (!md) {
    return "";
  }

  const rawHtml = isStandaloneHtmlDocument(md)
    ? md
    : (marked.parse(md, { gfm: true, breaks: true, async: false }) as string);

  return sanitizeWechatHtml(rawHtml);
}

/**
 * 自动从 Markdown 或 HTML 正文中提取前 N 字纯文本作为文章摘要。
 * @param content 原始 Markdown 或 HTML 正文
 * @param maxLength 最大截取字符数（默认 120）
 * @returns 清洗后的纯文本摘要
 */
export function extractDigest(content: string, maxLength = 120): string {
  const clean = content
    .replace(/```[\s\S]*?```/g, "")
    .replace(/!\[.*?\]\(.*?\)/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/[#*`>~_\[\]()\-]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return clean.slice(0, maxLength);
}

/**
 * 为净化后的 HTML 元素注入微信公众号优雅内联样式。
 * 注意代码块 `<pre><code>` 内的 `<code>` 不套用行内代码红字灰底样式，保持代码块整体暗色风格。
 * @param html 原始或已净化的 HTML 正文
 * @returns 注入内联样式并包裹居中容器的微信 HTML
 */
export function applyWechatInlineStyles(html: string): string {
  const safeHtml = sanitizeWechatHtml(html);
  const $ = cheerio.load(safeHtml, null, false);

  for (const [selector, style] of Object.entries(DEFAULT_STYLES)) {
    $(selector).each((_, element) => {
      // 代码块内的 <code> 继承 <pre> 配色，避免叠加行内代码背景
      if (selector === "code" && $(element).parent().is("pre")) {
        const existingCodeStyle = $(element).attr("style") || "";
        $(element).attr(
          "style",
          `font-family: Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 13px; background: transparent; color: inherit; padding: 0; ${existingCodeStyle}`.trim()
        );
        return;
      }

      const existingStyle = $(element).attr("style") || "";
      $(element).attr("style", `${style} ${existingStyle}`.trim());
    });
  }

  return `<section style="max-width: 677px; margin: 0 auto; box-sizing: border-box;">${$.html()}</section>`;
}
