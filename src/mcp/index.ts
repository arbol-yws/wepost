import { randomUUID } from "crypto";
// @ts-ignore
import express from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { ConfigManager } from "./config";
import { registerMcpTools } from "./tools";

const configManager = ConfigManager.getInstance();
const config = configManager.getConfig();

function createMcpServer(): Server {
  const server = new Server(
    {
      name: "wechat-draft-mcp",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
        logging: {},
      },
    }
  );

  registerMcpTools(server);
  return server;
}

// 创建 Express 应用，设置 body parser 上限为 10MB
const app: any = express();
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));

// 全局 CORS 支持
app.use((req: any, res: any, next: any) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, mcp-session-id, last-event-id");

  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

// 健康检测端点
app.get(["/health", "/"], async (req: any, res: any) => {
  const wechat = (await import("./wechat")).WeChatService.getInstance();
  const accounts = await wechat.listConfiguredAccounts();

  res.json({
    status: "ok",
    service: "WeChat Draft Box MCP Server",
    version: "1.0.0",
    protocols: ["Streamable HTTP (2025-11-25)", "HTTP+SSE (2024-11-05)"],
    endpoints: {
      streamableHttp: "/mcp",
      sse: "/sse",
      messages: "/message",
    },
    configuredAccounts: accounts.map((a: any) => ({
      name: a.name || a.appid,
      appid: a.appid,
      accountType: a.accountType || "service",
      authStatus: a.authStatus || "active",
    })),
  });
});

// API Key 鉴权中间件 (支持多种 Header 与 Query 参数格式)
const authMiddleware = (req: any, res: any, next: any) => {
  const authHeader =
    (req.headers["authorization"] as string) ||
    (req.headers["x-api-key"] as string) ||
    (req.headers["api-key"] as string) ||
    (req.headers["apikey"] as string) ||
    (req.headers["token"] as string);

  const queryApiKey =
    (req.query.apiKey as string) ||
    (req.query.api_key as string) ||
    (req.query.key as string) ||
    (req.query.token as string);

  const providedKey = authHeader || queryApiKey;

  if (!configManager.validateApiKey(providedKey)) {
    console.warn(`[MCP Auth] 鉴权失败: IP=${req.ip || req.socket.remoteAddress}, path=${req.path}`);
    res.status(401).json({
      error: "Unauthorized",
      message: "无效或缺失 API Key。请在请求头设置 Authorization: Bearer <key> 或 X-API-Key: <key>",
    });
    return;
  }
  next();
};

interface ActiveSession {
  transport: StreamableHTTPServerTransport | SSEServerTransport;
  open: number;
  lastActive: number;
}

const sessions = new Map<string, ActiveSession>();
const IDLE_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 1000;

const trackResponse = (session: ActiveSession, res: any) => {
  if (!res.socket || res.destroyed) return;
  session.open++;
  res.on("close", () => {
    session.open--;
    session.lastActive = Date.now();
  });
};

// 定期清理闲置会话
setInterval(() => {
  const cutoff = Date.now() - IDLE_MS;
  for (const [id, session] of Array.from(sessions.entries())) {
    if (session.open === 0 && session.lastActive < cutoff) {
      session.transport.close().catch(console.error);
      sessions.delete(id);
    }
  }
}, 60000).unref();

// =============================================================================
// 1. STREAMABLE HTTP TRANSPORT (最新官方标准推荐协议)
//    端点: /mcp (支持 POST / GET / DELETE)
// =============================================================================

app.all("/mcp", authMiddleware, async (req: any, res: any) => {
  try {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    const session = sessionId ? sessions.get(sessionId) : undefined;
    let transport: StreamableHTTPServerTransport;

    if (session) {
      if (session.transport instanceof StreamableHTTPServerTransport) {
        transport = session.transport;
        trackResponse(session, res);
      } else {
        res.status(400).json({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Bad Request: Session exists but uses a different transport protocol" },
          id: null,
        });
        return;
      }
    } else if (!sessionId && req.method === "POST" && isInitializeRequest(req.body)) {
      if (sessions.size >= MAX_SESSIONS) {
        res.status(503).json({ jsonrpc: "2.0", error: { code: -32000, message: "Too many open sessions" }, id: null });
        return;
      }

      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          console.log(`[MCP Streamable] 新会话已初始化: ${sid}`);
          sessions.set(sid, { transport, open: 0, lastActive: Date.now() });
        },
      });

      transport.onclose = () => {
        const sid = transport.sessionId;
        if (sid && sessions.has(sid)) {
          console.log(`[MCP Streamable] 会话关闭: ${sid}`);
          sessions.delete(sid);
        }
      };

      const server = createMcpServer();
      await server.connect(transport);
    } else if (sessionId) {
      res.status(404).json({ jsonrpc: "2.0", error: { code: -32001, message: "Session not found" }, id: null });
      return;
    } else {
      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Bad Request: No valid session ID provided or not an initialize request" },
        id: null,
      });
      return;
    }

    await transport.handleRequest(req, res, req.body);
  } catch (error: any) {
    console.error("[MCP Streamable] 处理请求异常:", error);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  }
});

// =============================================================================
// 2. HTTP+SSE TRANSPORT (向下兼容旧版 SSE 客户端)
//    端点: GET /sse 建立流, POST /message 发送消息
// =============================================================================

app.get("/sse", authMiddleware, async (req: any, res: any) => {
  console.log("[MCP SSE] 接收到 SSE 连接请求");
  if (sessions.size >= MAX_SESSIONS) {
    res.status(503).send("Too many open sessions");
    return;
  }

  const transport = new SSEServerTransport("/message", res);
  const session: ActiveSession = { transport, open: 0, lastActive: Date.now() };
  sessions.set(transport.sessionId, session);
  trackResponse(session, res);

  transport.onclose = () => {
    sessions.delete(transport.sessionId);
  };

  const server = createMcpServer();
  await server.connect(transport);
});

app.post(["/message", "/messages"], authMiddleware, async (req: any, res: any) => {
  const sessionId = (req.query.sessionId as string) || (req.headers["mcp-session-id"] as string);
  const session = sessions.get(sessionId);

  if (session && session.transport instanceof SSEServerTransport) {
    await session.transport.handlePostMessage(req, res, req.body);
  } else {
    res.status(400).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: `未找到活跃的 SSE 传输会话: ${sessionId || "未传 sessionId"}` },
      id: null,
    });
  }
});

app.listen(config.port, config.host, () => {
  console.log("==================================================");
  console.log(`🚀 微信公众号草稿箱 MCP 服务已启动 (双协议支持)`);
  console.log(`📡 监听地址: http://${config.host}:${config.port}`);
  console.log(`⚡ Streamable HTTP 端点 (最新规范推荐): http://${config.host}:${config.port}/mcp`);
  console.log(`🔗 HTTP+SSE 端点 (兼容旧版客户端): http://${config.host}:${config.port}/sse`);
  console.log(`🔑 认证 API Key (32位+随机串): ${config.apiKey}`);
  console.log(`📱 已配置公众号: ${config.accounts.length} 个`);
  config.accounts.forEach((acc, idx) => {
    console.log(`   [${idx + 1}] ${acc.name || "未命名"} (${acc.appid})`);
  });
  console.log("==================================================");
});

process.on("SIGINT", async () => {
  console.log("\n[MCP] 正在关闭服务并断开所有活跃会话...");
  for (const [sid, { transport }] of Array.from(sessions.entries())) {
    try {
      await transport.close();
    } catch {}
  }
  process.exit(0);
});
