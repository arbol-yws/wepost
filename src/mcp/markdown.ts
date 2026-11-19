import * as cheerio from "cheerio";

// 优雅微信公众号样式映射表
const DEFAULT_STYLES: Record<string, string> = {
  p: "font-size: 16px; line-height: 1.75; letter-spacing: 0.5px; color: #333333; margin-bottom: 16px; word-break: break-word;",
  section: "font-size: 16px; line-height: 1.75; color: #333333; margin-bottom: 16px;",
  h1: "font-size: 22px; font-weight: bold; color: #111111; margin-top: 24px; margin-bottom: 16px; border-bottom: 2px solid #07c160; padding-bottom: 8px;",
  h2: "font-size: 19px; font-weight: bold; color: #111111; margin-top: 20px; margin-bottom: 14px; padding-left: 8px; border-left: 4px solid #07c160;",
  h3: "font-size: 17px; font-weight: bold; color: #222222; margin-top: 16px; margin-bottom: 10px;",
  blockquote: "margin: 16px 0; padding: 12px 16px; background: #f7f7f7; border-left: 4px solid #07c160; color: #666666; border-radius: 4px;",
  pre: "font-family: Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 13px; background-color: #282c34; color: #abb2bf; border-radius: 4px; padding: 12px; overflow-x: auto; margin: 16px 0;",
  code: "font-family: Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 14px; background-color: #f3f4f6; color: #eb5757; padding: 2px 6px; border-radius: 3px;",
  img: "max-width: 100% !important; height: auto !important; display: block; margin: 16px auto; border-radius: 4px;",
  ul: "margin: 12px 0 16px 20px; padding-left: 0;",
  ol: "margin: 12px 0 16px 20px; padding-left: 0;",
  li: "margin-bottom: 6px; line-height: 1.6; color: #333333;",
};

/**
 * 极简 Markdown 转 HTML 解析器 (支持常用标题、段落、列表、代码块、加粗、引用与图片)
 */
export function simpleMarkdownToHtml(md: string): string {
  // 如果已经是 HTML 则直接返回
  if (/<(p|div|section|h[1-6]|ul|ol|table)/i.test(md)) {
    return md;
  }

  const lines = md.split("\n");
  const output: string[] = [];
  let inCodeBlock = false;
  let codeBuffer: string[] = [];
  let inList = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 代码块
    if (line.trim().startsWith("```")) {
      if (inCodeBlock) {
        output.push(`<pre><code>${codeBuffer.join("\n")}</code></pre>`);
        codeBuffer = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBuffer.push(
        line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      );
      continue;
    }

    // 标题
    const h3Match = line.match(/^###\s+(.*)/);
    if (h3Match) {
      if (inList) { output.push("</ul>"); inList = false; }
      output.push(`<h3>${h3Match[1]}</h3>`);
      continue;
    }
    const h2Match = line.match(/^##\s+(.*)/);
    if (h2Match) {
      if (inList) { output.push("</ul>"); inList = false; }
      output.push(`<h2>${h2Match[1]}</h2>`);
      continue;
    }
    const h1Match = line.match(/^#\s+(.*)/);
    if (h1Match) {
      if (inList) { output.push("</ul>"); inList = false; }
      output.push(`<h1>${h1Match[1]}</h1>`);
      continue;
    }

    // 引用块
    const quoteMatch = line.match(/^>\s+(.*)/);
    if (quoteMatch) {
      if (inList) { output.push("</ul>"); inList = false; }
      output.push(`<blockquote>${quoteMatch[1]}</blockquote>`);
      continue;
    }

    // 无序列表
    const listMatch = line.match(/^[\*\-]\s+(.*)/);
    if (listMatch) {
      if (!inList) { output.push("<ul>"); inList = true; }
      output.push(`<li>${listMatch[1]}</li>`);
      continue;
    } else if (inList) {
      output.push("</ul>");
      inList = false;
    }

    // 空行
    if (!line.trim()) {
      continue;
    }

    // 行内格式：图片 ![alt](url)
    let parsedLine = line.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" />');
    // 行内格式：加粗 **text**
    parsedLine = parsedLine.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    // 行内格式：行内代码 `code`
    parsedLine = parsedLine.replace(/`([^`]+)`/g, "<code>$1</code>");

    output.push(`<p>${parsedLine}</p>`);
  }

  if (inList) output.push("</ul>");
  if (inCodeBlock) output.push(`<pre><code>${codeBuffer.join("\n")}</code></pre>`);

  return output.join("\n");
}

/**
 * 自动截取正文前 120 字纯文本作为摘要
 */
export function extractDigest(content: string, maxLength = 120): string {
  // 去除 Markdown 格式与 HTML 标签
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
 * 应用微信内联样式并提取所有图片元素
 */
export function applyWechatInlineStyles(html: string): string {
  const $ = cheerio.load(html, null, false);

  for (const [selector, style] of Object.entries(DEFAULT_STYLES)) {
    $(selector).each((_, element) => {
      const existingStyle = $(element).attr("style") || "";
      $(element).attr("style", `${style} ${existingStyle}`.trim());
    });
  }

  return `<section style="max-width: 677px; margin: 0 auto; box-sizing: border-box;">${$.html()}</section>`;
}
