/**
 * 文件职责：微信公众号草稿箱 MCP HTTP 服务端入口（支持 Streamable HTTP 与 HTTP+SSE 双协议），
 * 提供 Header-only API Key 鉴权、脱敏启动日志、按环境变量可控的 CORS 策略、
 * 初始化失败会话清理，以及 SIGINT/SIGTERM 优雅停机（关闭 HTTP、MCP 会话与 Prisma 连接）。
 */
import { randomUUID } from "crypto";
import express, { Request, Response, NextFunction } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { prisma } from "../lib/prisma";
import { ConfigManager, extractMcpAuthKey, maskApiKey } from "./config";
import { registerMcpTools } from "./tools";

const configManager = ConfigManager.getInstance();
configManager.assertProductionSecurity();
const config = configManager.getConfig();

/**
 * 活跃 MCP 传输会话元数据。
 */
interface ActiveSession {
  /** 当前会话绑定的传输层实例（Streamable HTTP 或 SSE） */
  transport: StreamableHTTPServerTransport | SSEServerTransport;
  /** 当前挂起的活跃 HTTP 响应流数量 */
  open: number;
  /** 最近一次活跃时间戳（UTC 毫秒） */
  lastActive: number;
}

/**
 * 创建并注册全部微信工具的 MCP Server 实例。
 * @returns 已挂载工具处理器的 MCP Server
 */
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

const app = express();
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));

/**
 * 根据 MCP_CORS_ORIGIN 环境变量执行受控 CORS 响应头设置，默认不再无条件放行 `*`。
 * @param req Express 请求对象
 * @param res Express 响应对象
 * @param next 下一步中间件回调
 */
app.use((req: Request, res: Response, next: NextFunction) => {
  const requestOrigin = req.headers.origin;
  const allowedOrigins = config.corsOrigins;

  if (allowedOrigins.includes("*")) {
    res.header("Access-Control-Allow-Origin", "*");
  } else if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
    res.header("Access-Control-Allow-Origin", requestOrigin);
    res.header("Vary", "Origin");
  }

  res.header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.header(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-API-Key, mcp-session-id, last-event-id"
  );

  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

/**
 * 精简健康检测端点（GET /health 与 GET /），不暴露任何公众号名称、AppID 或敏感配置。
 */
app.get(["/health", "/"], (_req: Request, res: Response) => {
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
  });
});

/**
 * API Key 鉴权中间件：优先匹配数据库管理的多把 API Key，同时兼容环境变量 MCP_API_KEY；
 * 默认仅接受请求头传递密钥，可通过 MCP_ALLOW_QUERY_AUTH=true 临时开启兼容过渡。
 * @param req Express 请求对象
 * @param res Express 响应对象
 * @param next 下一步中间件回调
 */
const authMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const providedKey = extractMcpAuthKey(req);
    const isValid = await configManager.validateApiKeyAsync(providedKey);

    if (!isValid) {
      console.warn(
        `[MCP Auth] 鉴权失败: IP=${req.ip || req.socket.remoteAddress}, path=${req.path}`
      );
      res.status(401).json({
        code: "unauthorized",
        error: "Unauthorized",
        message:
          "无效或缺失 API Key。请在请求头设置 Authorization: Bearer <key> 或 X-API-Key: <key>",
      });
      return;
    }
    next();
  } catch (err: any) {
    console.error("[MCP Auth] 鉴权校验异常:", err?.message || err);
    res.status(500).json({
      code: "auth_internal_error",
      error: "Internal Server Error",
      message: "API Key 鉴权服务暂不可用",
    });
  }
};

const sessions = new Map<string, ActiveSession>();
const IDLE_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 1000;

/**
 * 跟踪单次 HTTP 响应流的生命周期，用于判定会话闲置回收。
 * @param session 活跃会话对象
 * @param res Express 响应对象
 */
const trackResponse = (session: ActiveSession, res: Response) => {
  if (!res.socket || res.destroyed) return;
  session.open++;
  res.on("close", () => {
    session.open = Math.max(0, session.open - 1);
    session.lastActive = Date.now();
  });
};

// 定期清理长时间无活动的闲置会话
const cleanupTimer = setInterval(() => {
  const cutoff = Date.now() - IDLE_MS;
  for (const [id, session] of Array.from(sessions.entries())) {
    if (session.open === 0 && session.lastActive < cutoff) {
      session.transport.close().catch(console.error);
      sessions.delete(id);
    }
  }
}, 60_000);
cleanupTimer.unref();

// =============================================================================
// 1. STREAMABLE HTTP TRANSPORT (端点: /mcp, 支持 POST / GET / DELETE)
// =============================================================================
app.all("/mcp", authMiddleware, async (req: Request, res: Response) => {
  let newlyCreatedTransport: StreamableHTTPServerTransport | null = null;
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
          code: "invalid_transport",
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "Bad Request: Session exists but uses a different transport protocol",
          },
          id: null,
        });
        return;
      }
    } else if (!sessionId && req.method === "POST" && isInitializeRequest(req.body)) {
      if (sessions.size >= MAX_SESSIONS) {
        res.status(503).json({
          code: "too_many_sessions",
          jsonrpc: "2.0",
          error: { code: -32000, message: "Too many open sessions" },
          id: null,
        });
        return;
      }

      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          console.log(`[MCP Streamable] 新会话已初始化: ${sid}`);
          sessions.set(sid, { transport, open: 0, lastActive: Date.now() });
        },
      });
      newlyCreatedTransport = transport;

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
      res.status(404).json({
        code: "session_not_found",
        jsonrpc: "2.0",
        error: { code: -32001, message: "Session not found" },
        id: null,
      });
      return;
    } else {
      res.status(400).json({
        code: "invalid_session_request",
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message:
            "Bad Request: No valid session ID provided or not an initialize request",
        },
        id: null,
      });
      return;
    }

    await transport.handleRequest(req, res, req.body);
  } catch (error: any) {
    // 若初始化阶段抛出异常，清理可能残留的空 session 防止内存泄漏
    if (newlyCreatedTransport) {
      const sid = newlyCreatedTransport.sessionId;
      if (sid) {
        sessions.delete(sid);
      }
      await newlyCreatedTransport.close().catch(() => {});
    }
    console.error("[MCP Streamable] 处理请求异常:", error);
    if (!res.headersSent) {
      res.status(500).json({
        code: "internal_error",
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
});

// =============================================================================
// 2. HTTP+SSE TRANSPORT (端点: GET /sse 建立流, POST /message 发送消息)
// =============================================================================
app.get("/sse", authMiddleware, async (_req: Request, res: Response) => {
  console.log("[MCP SSE] 接收到 SSE 连接请求");
  if (sessions.size >= MAX_SESSIONS) {
    res.status(503).json({
      code: "too_many_sessions",
      message: "Too many open sessions",
    });
    return;
  }

  const transport = new SSEServerTransport("/message", res);
  const session: ActiveSession = { transport, open: 0, lastActive: Date.now() };
  sessions.set(transport.sessionId, session);
  trackResponse(session, res);

  transport.onclose = () => {
    sessions.delete(transport.sessionId);
  };

  try {
    const server = createMcpServer();
    await server.connect(transport);
  } catch (error: any) {
    // 连接或初始化失败时立即移除残留会话并释放传输对象
    sessions.delete(transport.sessionId);
    await transport.close().catch(() => {});
    console.error("[MCP SSE] 建立 SSE 会话失败:", error);
    if (!res.headersSent) {
      res.status(500).json({
        code: "sse_init_failed",
        message: error?.message || "建立 SSE 会话失败",
      });
    }
  }
});

app.post(["/message", "/messages"], authMiddleware, async (req: Request, res: Response) => {
  const sessionId =
    (req.query.sessionId as string | undefined) ||
    (req.headers["mcp-session-id"] as string | undefined);
  const session = sessionId ? sessions.get(sessionId) : undefined;

  if (session && session.transport instanceof SSEServerTransport) {
    await session.transport.handlePostMessage(req, res, req.body);
  } else {
    res.status(400).json({
      code: "session_not_found",
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: `未找到活跃的 SSE 传输会话: ${sessionId || "未传 sessionId"}`,
      },
      id: null,
    });
  }
});

const httpServer = app.listen(config.port, config.host, () => {
  console.log("==================================================");
  console.log("🚀 微信公众号草稿箱 MCP 服务已启动 (双协议支持)");
  console.log(`📡 监听地址: http://${config.host}:${config.port}`);
  console.log(`⚡ Streamable HTTP 端点: http://${config.host}:${config.port}/mcp`);
  console.log(`🔗 HTTP+SSE 端点: http://${config.host}:${config.port}/sse`);
  console.log(
    `🔑 鉴权模式: 数据库 API Key 优先${
      config.apiKey
        ? ` + 静态 MCP_API_KEY 兼容 (${maskApiKey(config.apiKey)})`
        : "（未配置静态 MCP_API_KEY）"
    }`
  );
  console.log(
    `🌐 CORS 允许来源: ${
      config.corsOrigins.length > 0 ? config.corsOrigins.join(", ") : "(未开启跨域)"
    }`
  );
  console.log(`📱 本地静态配置公众号数: ${config.accounts.length}`);
  console.log("==================================================");
});

let shuttingDown = false;

/**
 * 优雅停机处理函数：停止接收新连接、关闭所有活跃 MCP 传输会话并断开 Prisma 数据库连接。
 * @param signal 触发停机的操作系统信号名（SIGINT / SIGTERM）
 */
async function gracefulShutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`\n[MCP] 收到 ${signal} 信号，正在优雅关闭 HTTP、MCP 会话与数据库连接...`);
  clearInterval(cleanupTimer);

  // 兜底强制退出保护（10 秒）
  const forceExitTimer = setTimeout(() => {
    console.error("[MCP] 优雅停机超时，强制退出进程");
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  try {
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });

    for (const [sid, { transport }] of Array.from(sessions.entries())) {
      try {
        await transport.close();
      } catch (err) {
        console.warn(`[MCP] 关闭会话 ${sid} 失败:`, err);
      }
      sessions.delete(sid);
    }

    await prisma.$disconnect();
    console.log("[MCP] 资源释放完毕，安全退出。");
    process.exit(0);
  } catch (err) {
    console.error("[MCP] 停机过程中发生异常:", err);
    process.exit(1);
  }
}

process.on("SIGINT", () => {
  void gracefulShutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void gracefulShutdown("SIGTERM");
});
