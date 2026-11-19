import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerMcpTools } from "./tools";

async function main() {
  const server = new Server(
    {
      name: "wechat-draft-mcp",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  registerMcpTools(server);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[MCP Stdio] 微信公众号草稿箱 MCP Stdio 服务已连接就绪");
}

main().catch((err) => {
  console.error("[MCP Stdio] 启动失败:", err);
  process.exit(1);
});
