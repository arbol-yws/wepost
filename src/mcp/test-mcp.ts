/**
 * 文件职责：MCP 模块本地快速冒烟脚本，校验配置加载（脱敏）、Markdown 安全渲染与工具清单注册。
 */
import { ConfigManager, maskApiKey } from "./config";
import { simpleMarkdownToHtml, extractDigest, applyWechatInlineStyles } from "./markdown";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { registerMcpTools } from "./tools";

/**
 * 运行 MCP 冒烟检查。
 */
async function runTests() {
  console.log("=== 开始 MCP 模块自测 ===\n");

  console.log("1. 测试 ConfigManager...");
  const config = ConfigManager.getInstance().getConfig();
  console.log(`   API Key (脱敏): ${maskApiKey(config.apiKey)}`);
  console.log(`   Port: ${config.port}`);
  console.log("   [通过] ConfigManager 加载正常");

  console.log("\n2. 测试 Markdown 与安全样式处理...");
  const md = `# 测试大标题
这是一段普通段落，包含 **加粗文本** 和 \`行内代码\`。

> 这是一个引述提示块

![示例配图](https://example.com/test.jpg)
`;
  const html = simpleMarkdownToHtml(md);
  const styledHtml = applyWechatInlineStyles(html);
  if (!styledHtml.includes("font-size: 22px")) {
    throw new Error("样式内联化未包含 h1 样式！");
  }
  console.log("   [通过] Markdown 与样式处理测试成功");

  console.log("\n3. 测试摘要自动截取...");
  const sampleText =
    "## 标题\n这是一篇关于 AI 深度思考模型的长文章，今天我们将深入探讨模型如何在长上下文中保持逻辑连贯。";
  const digest = extractDigest(sampleText, 20);
  if (digest.includes("#")) throw new Error("摘要未过滤 Markdown 字符！");
  console.log("   [通过] 摘要自动提取测试成功");

  console.log("\n4. 测试 MCP 工具注册清单...");
  const server = new Server(
    { name: "test-server", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );
  registerMcpTools(server);

  // @ts-expect-error 读取内部注册处理器验证工具清单
  const listHandler = server._requestHandlers.get(ListToolsRequestSchema.shape.method.value);
  if (!listHandler) throw new Error("未注册 ListTools 处理器！");
  const toolsResult = await listHandler({ method: "tools/list", params: {} }, {});
  const toolNames = toolsResult.tools.map((t: any) => t.name);

  const expectedTools = [
    "list_accounts",
    "create_draft",
    "list_drafts",
    "get_draft",
    "update_draft",
    "delete_draft",
  ];
  for (const t of expectedTools) {
    if (!toolNames.includes(t)) {
      throw new Error(`缺少工具: ${t}`);
    }
  }
  console.log("   [通过] MCP 工具清单注册正常！");
  console.log("\n🎉 全部冒烟检查通过！");
}

runTests().catch((e) => {
  console.error("❌ 测试失败:", e);
  process.exit(1);
});
