#!/bin/sh
set -eu

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[Docker] 错误：未配置 PostgreSQL 数据库连接串 DATABASE_URL" >&2
  exit 1
fi

echo "[Docker] 正在检查并同步 PostgreSQL 数据库结构..."
npx prisma db push --skip-generate

SERVICE_MODE="${SERVICE_MODE:-all}"

if [ "$SERVICE_MODE" = "mcp" ]; then
  echo "[Docker] 启动模式: 仅 MCP 服务 (端口: ${MCP_PORT:-3001})..."
  exec npm run mcp
elif [ "$SERVICE_MODE" = "web" ]; then
  echo "[Docker] 启动模式: 仅 Web 管理后台 (端口: ${PORT:-3000})..."
  exec npm start
else
  echo "[Docker] 启动模式: 全功能模式 (Web 管理后台 :${PORT:-3000} + MCP 服务 :${MCP_PORT:-3001})..."

  # 启动 MCP 服务与 Next.js Web 服务
  npm run mcp &
  MCP_PID=$!

  npm start &
  WEB_PID=$!

  STOPPING=0

  # 转发终止信号到两个子进程并等待退出（兼容 Alpine /bin/sh POSIX 语法）
  shutdown_children() {
    if [ "$STOPPING" -eq 1 ]; then
      return
    fi
    STOPPING=1
    echo "[Docker] 收到关闭信号，正在优雅停止 Web ($WEB_PID) 与 MCP ($MCP_PID)..."
    kill -TERM "$MCP_PID" 2>/dev/null || true
    kill -TERM "$WEB_PID" 2>/dev/null || true
    wait "$MCP_PID" 2>/dev/null || true
    wait "$WEB_PID" 2>/dev/null || true
    exit 0
  }

  trap shutdown_children TERM INT

  # POSIX 兼容的子进程存活守护循环（兼容 Alpine BusyBox /bin/sh）
  while true; do
    if ! kill -0 "$MCP_PID" 2>/dev/null; then
      echo "[Docker] MCP 进程 ($MCP_PID) 已异常退出，正在停止 Web 进程..." >&2
      kill -TERM "$WEB_PID" 2>/dev/null || true
      wait "$WEB_PID" 2>/dev/null || true
      exit 1
    fi

    if ! kill -0 "$WEB_PID" 2>/dev/null; then
      echo "[Docker] Web 进程 ($WEB_PID) 已异常退出，正在停止 MCP 进程..." >&2
      kill -TERM "$MCP_PID" 2>/dev/null || true
      wait "$MCP_PID" 2>/dev/null || true
      exit 1
    fi

    sleep 1
  done
fi
