# ==========================================
# Stage 1: 构建阶段 (Dependencies & Build)
# ==========================================
FROM node:20-alpine AS builder

WORKDIR /app

# 安装 Prisma 所需的 openssl 与基础构建库
RUN apk add --no-cache openssl libc6-compat

# 安装依赖（优先使用锁定文件保证可复现构建）
COPY package.json package-lock.json ./
RUN npm ci

# 拷贝 Prisma Schema 并生成客户端
COPY prisma ./prisma
RUN npx prisma generate

# 拷贝项目源码与静态目录并构建 Next.js
COPY tsconfig.json next.config.mjs tailwind.config.ts postcss.config.mjs ./
COPY src ./src
COPY public ./public

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

RUN npm run build

# ==========================================
# Stage 2: 生产运行阶段 (Runner)
# ==========================================
FROM node:20-alpine AS runner

WORKDIR /app

# 运行时必要依赖 (openssl 供 Prisma 连接 PostgreSQL, curl 供健康检查)
RUN apk add --no-cache openssl libc6-compat curl

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV MCP_PORT=3001
ENV IMAGE_DIR=/app/data/images

# 拷贝 node_modules 与构建产物
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/src ./src
COPY --from=builder /app/tsconfig.json ./tsconfig.json

# 拷贝入口脚本并准备运行时目录
COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh && \
    mkdir -p /app/data/images /app/config

# 暴露端口：3000 (Web 管理界面), 3001 (MCP Streamable HTTP / SSE 接口)
EXPOSE 3000 3001

# 健康检查
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:3000/login || curl -f http://localhost:3001/health || exit 1

ENTRYPOINT ["./docker-entrypoint.sh"]
