#!/bin/sh
set -e

echo "[Docker] 正在检查并同步 SQLite 数据库..."
npx prisma db push --skip-generate

SERVICE_MODE=${SERVICE_MODE:-all}

if [ "$SERVICE_MODE" = "mcp" ]; then
  echo "[Docker] 启动模式: 仅 MCP 服务 (端口: ${MCP_PORT:-3001})..."
  exec npm run mcp
elif [ "$SERVICE_MODE" = "web" ]; then
  echo "[Docker] 启动模式: 仅 Web 管理后台 (端口: ${PORT:-3000})..."
  exec npm start
else
  echo "[Docker] 启动模式: 全功能模式 (Web 管理后台 :3000 + MCP 服务 :3001)..."
  # 启动 MCP 服务于后台
  npm run mcp &
  MCP_PID=$!

  # 启动 Next.js Web UI
  npm start &
  WEB_PID=$!

  # 信号处理与进程托管
  trap 'echo "[Docker] 收到关闭信号，正在退出..."; kill $MCP_PID $WEB_PID; exit 0' SIGTERM SIGINT

  wait -n $MCP_PID $WEB_PID
fi
