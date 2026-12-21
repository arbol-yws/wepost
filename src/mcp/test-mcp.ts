import { ConfigManager, maskApiKey } from "./config";
import { ImageCache } from "./cache";
import { simpleMarkdownToHtml, extractDigest, applyWechatInlineStyles } from "./markdown";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { registerMcpTools } from "./tools";

async function runTests() {
  console.log("=== 开始 MCP 模块自测 ===\n");

  // 1. 测试 ConfigManager
  console.log("1. 测试 ConfigManager...");
  const config = ConfigManager.getInstance().getConfig();
  console.log(`   API Key (脱敏): ${maskApiKey(config.apiKey)}`);
  console.log(`   Port: ${config.port}`);
  console.log("   [通过] ConfigManager 加载正常");

  // 2. 测试 Markdown 与样式处理
  console.log("\n2. 测试 Markdown 与样式处理...");
  const md = `# 测试大标题
这是一段普通段落，包含 **加粗文本** 和 \`行内代码\`。

> 这是一个引述提示块

![示例配图](https://example.com/test.jpg)
`;
  const html = simpleMarkdownToHtml(md);
  console.log("   生成的 HTML 预览:\n", html.slice(0, 150) + "...");
  const styledHtml = applyWechatInlineStyles(html);
  if (!styledHtml.includes("font-size: 22px")) {
    throw new Error("样式内联化未包含 h1 样式！");
  }
  console.log("   [通过] Markdown 与样式处理测试成功");

  // 3. 测试 摘要提取
  console.log("\n3. 测试摘要自动截取...");
  const sampleText = "## 标题\n这是一篇关于 AI 深度思考模型的长文章，今天我们将深入探讨模型如何在长上下文中保持逻辑连贯，并给出关键评测指标。";
  const digest = extractDigest(sampleText, 20);
  console.log(`   提取结果 (前20字): "${digest}"`);
  if (digest.includes("#")) throw new Error("摘要未过滤 Markdown 字符！");
  console.log("   [通过] 摘要自动提取测试成功");

  // 4. 测试图片缓存与隔离
  console.log("\n4. 测试图片去重缓存...");
  const cache = ImageCache.getInstance();
  cache.setContentImage("wx_test_1", "img_hash_123", "http://mmbiz.qpic.cn/url_1");
  const hit1 = cache.getContentImage("wx_test_1", "img_hash_123");
  const hit2 = cache.getContentImage("wx_test_2", "img_hash_123"); // 另一个 appid 应该隔离
  if (hit1 !== "http://mmbiz.qpic.cn/url_1") throw new Error("缓存命中失败！");
  if (hit2 !== null) throw new Error("账号间图片缓存未隔离！");
  console.log("   [通过] 图片去重与多账号隔离测试成功");

  // 5. 测试 MCP 工具注册清单
  console.log("\n5. 测试 MCP 5 个工具注册...");
  const server = new Server(
    { name: "test-server", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );
  registerMcpTools(server);

  // 模拟请求 ListTools
  // @ts-ignore
  const listHandler = server._requestHandlers.get(ListToolsRequestSchema.shape.method.value);
  if (!listHandler) throw new Error("未注册 ListTools 处理器！");
  const toolsResult = await listHandler({ method: "tools/list", params: {} }, {});
  const toolNames = toolsResult.tools.map((t: any) => t.name);
  console.log("   已注册工具列表:", toolNames);

  const expectedTools = ["create_draft", "list_drafts", "get_draft", "update_draft", "delete_draft"];
  for (const t of expectedTools) {
    if (!toolNames.includes(t)) {
      throw new Error(`缺少工具: ${t}`);
    }
  }
  console.log("   [通过] 5 个工具全部正确注册且符合 MCP 规范！");

  console.log("\n🎉 全部单元与集成自测通过！");
}

runTests().catch((e) => {
  console.error("❌ 测试失败:", e);
  process.exit(1);
});
