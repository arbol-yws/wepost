# WePost — 微信公众号发布管理平台与 MCP 服务

基于 Next.js 14 + TypeScript + Tailwind CSS + Prisma + PostgreSQL 构建的自托管微信公众号多账号发布平台与 **Model Context Protocol (MCP)** 服务，支持 Web 创作排版、图片防盗链自动转链、草稿管理、正式发表，以及通过 Claude Desktop / Cursor 等 AI 客户端直接调用微信草稿与发布工作流。

---

## 核心特性

- **双协议 MCP 服务（13 个内置工具）**
  - 首选 **Streamable HTTP (`/mcp`)**，同时兼容传统 **HTTP+SSE (`/sse` + `/message`)** 与 stdio 模式。
  - 覆盖账号查询/改名、图文与小绿书贴图草稿增删改查、本地暂存与延迟推送、已发布文章增量同步、正式发表与状态追踪全流程。
- **多把独立 API Key 统一鉴权**
  - 内置 Web 后台 **API Key 管理**（`/api-keys`），支持为不同客户端（如 Claude Desktop、Cursor、自动化脚本）签发独立密钥、设置过期时间、随时启停或吊销。
  - 密钥仅存 SHA-256 哈希与脱敏前缀，完整明文仅在创建瞬间展示一次；同时兼容原有环境变量 `MCP_API_KEY`，无有效密钥时默认拒绝访问。
- **多公众号统一管理与安全加固**
  - 支持多公众号绑定与一键切换，接口输出严格脱敏（绝不返回 `appsecret` / `accessToken`）。
  - 共享 `stable_token` 并发去重锁与 `40001` 自动重试、SSRF 与目录穿越防护、HTML 渲染 XSS 净化、登录滑动窗口限流。
- **Markdown / 富文本排版与图片管线**
  - 实时左右分栏预览编辑器，自动将 Markdown 转为微信内联样式 HTML。
  - 批量转存正文外链与本地白名单目录（`IMAGE_DIR`）图片至微信 CDN（`mmbiz.qpic.cn`），自动去重缓存封面与正文素材。

---

## 快速开始

### 方式一：Docker Compose（推荐）

```bash
# 1. 克隆仓库并准备环境变量
git clone https://github.com/arbol-yws/wepost.git
cd wepost
cp .env.example .env

# 2. 编辑 .env，至少填写以下必填项：
#    POSTGRES_PASSWORD / ADMIN_PASSWORD / AUTH_SECRET
#    （可选）MCP_API_KEY 或启动后在 Web 后台「API Key 管理」中创建独立密钥

# 3. 启动 PostgreSQL + Web 管理后台 (:3000) + MCP 服务 (:3001)
docker compose up -d --build
```

启动完成后：
- 管理后台：`http://localhost:3000`
- MCP 健康检查：`http://localhost:3001/health`

### 方式二：本地开发运行

需要 Node.js 20+ 与可用的 PostgreSQL 实例：

```bash
# 1. 安装依赖
npm install

# 2. 复制并配置环境变量（确保 DATABASE_URL 指向可用 PostgreSQL）
cp .env.example .env

# 3. 生成 Prisma Client 并推送表结构
npx prisma generate
npx prisma db push

# 4. 启动 Web 管理后台（端口 3000）
npm run dev

# 5. 另开终端启动 MCP HTTP 服务（端口 3001）
npm run mcp
```

---

## 环境变量说明

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `DATABASE_URL` | 是 | — | PostgreSQL 连接字符串 |
| `ADMIN_PASSWORD` | 生产必填 | 本地开发回退临时口令 | Web 管理后台管理员登录密码 |
| `AUTH_SECRET` | 生产必填 | 本地开发回退临时密钥 | Session Cookie HMAC 签名密钥（建议 ≥ 32 字节随机串） |
| `MCP_API_KEY` | 否 | 空 | 可选兼容静态密钥；推荐使用 Web 后台「API Key 管理」签发多把独立密钥。若数据库与该变量均无有效 Key，则默认拒绝访问 |
| `DEFAULT_AUTHOR` | 否 | `""`（空字符串） | 新建/更新草稿未传 `author` 时的默认作者署名 |
| `IMAGE_DIR` | 否 | `./data/images` | 本地图片上传与 MCP 读取的白名单根目录 |
| `SERVICE_MODE` | 否 | `all` | Docker 启动模式：`all`（Web+MCP）、`web` 或 `mcp` |
| `PORT` | 否 | `3000` | Web 管理后台监听端口 |
| `MCP_PORT` | 否 | `3001` | MCP HTTP 服务监听端口 |
| `MCP_HOST` | 否 | `0.0.0.0` | MCP HTTP 服务绑定地址 |
| `COOKIE_SECURE` | 否 | 自动按协议判定 | 强制指定登录 Cookie `Secure` 属性（`true` / `false`） |
| `MCP_CORS_ORIGIN` | 否 | 空（拒绝跨域） | 允许跨域访问 MCP 的 Origin 白名单（逗号分隔） |
| `MCP_ALLOW_QUERY_AUTH` | 否 | `false` | 是否临时兼容 URL Query 传参鉴权（默认关闭，不建议开启） |
| `WECHAT_NAME` / `WECHAT_APPID` / `WECHAT_APPSECRET` | 否 | 空 | 可选通过环境变量预置单个默认公众号凭据 |

---

## API Key 管理与 MCP 接入

### 1. 创建 API Key

1. 登录 Web 管理后台，进入左侧导航栏 **API Key 管理**（`/api-keys`）；
2. 点击 **新建 API Key**，填写用途名称（如 `Claude Desktop`、`自动化脚本`）和可选过期时间；
3. 创建成功后立即复制完整明文密钥（格式 `wp_...`，仅此一次展示，服务端只存储 SHA-256 哈希与脱敏前缀）。

> 管理接口（需管理员登录 Session Cookie 鉴权）：
> - `GET /api/api-keys` — 查询 API Key 列表（不含哈希与明文）
> - `POST /api/api-keys` — 创建新 Key（仅本次返回完整明文 `key`）
> - `PATCH /api/api-keys/:id` — 修改名称、启用/停用（`isActive`）或过期时间（`expiresAt`）
> - `DELETE /api/api-keys/:id` — 永久吊销并删除 Key

### 2. MCP 客户端配置示例

所有 MCP 与开放 HTTP API 请求均通过请求头鉴权（支持 `Authorization: Bearer <API_KEY>` 或 `X-API-Key: <API_KEY>`）：

#### Streamable HTTP（推荐：Claude Desktop / Cursor / 现代 MCP 客户端）

```json
{
  "mcpServers": {
    "wepost": {
      "type": "streamable-http",
      "url": "https://your-domain.com/mcp",
      "headers": {
        "Authorization": "Bearer wp_your_generated_api_key"
      }
    }
  }
}
```

#### HTTP+SSE（兼容旧版客户端）

```json
{
  "mcpServers": {
    "wepost": {
      "type": "sse",
      "url": "https://your-domain.com/sse",
      "headers": {
        "Authorization": "Bearer wp_your_generated_api_key"
      }
    }
  }
}
```

---

## MCP 工具清单（共 13 个）

| 工具名称 | 功能说明 | 必填参数 |
| :--- | :--- | :--- |
| **`list_accounts`** | 获取系统当前已配置的公众号列表（脱敏） | 无 |
| **`create_draft`** | 新建普通图文草稿（Markdown/HTML 排版、图片转链，支持 `only_local` 仅存本地） | `appid`, `title`, `content`, `cover_image` |
| **`create_newspic_draft`** | 新建小绿书/贴图（`newspic`）草稿（1~20 张图，支持 `only_local`） | `appid`, `title`, `content`, `images` |
| **`push_draft_to_wechat`** | 将本地暂存草稿推送至微信草稿箱（已有 `mediaId` 时原地更新） | `appid`, `local_id` |
| **`list_drafts`** | 分页拉取微信公众号草稿箱列表（`offset >= 0`, `1 <= count <= 20`） | `appid` |
| **`list_published_articles`** | 增量拉取已发布文章列表与永久公开链接（需企业/认证公众号权限） | `appid` |
| **`get_draft`** | 读取单篇草稿详情 | `appid`, `media_id` |
| **`update_draft`** | 整篇更新草稿（图片自动去重缓存） | `appid`, `media_id`, `title`, `content`, `cover_image` |
| **`delete_draft`** | 删除草稿箱中指定草稿 | `appid`, `media_id` |
| **`publish_draft`** | 正式发布草稿（支持 `publish` 发表模式与 `mass_send` 群发模式） | `appid` 及 (`media_id` 或 `local_id`) |
| **`get_publish_status`** | 查询发表任务审核进度（覆盖 0~6 全部状态码）并自动回写永久链接 | `appid`, `publish_id` |
| **`update_account`** | 修改已配置公众号的名称、AppSecret、原始 ID 或账号类型 | `appid` |
| **`rename_account`** | 给已配置公众号改名（`update_account` 便捷别名） | `appid`, `name` |

### 参数说明

- **`content`**：支持 Markdown 或 HTML，服务端自动净化 XSS 并内联微信排版样式。
- **`cover_image` / `images` / `content_images`**：支持公网 HTTP(S) 图片 URL、Base64、已有微信 `media_id`，或位于 `IMAGE_DIR`（默认 `./data/images`）白名单目录内的本地图片路径。
- **`digest`**：选填，不填时自动截取正文前 120 字纯文本。
- **`author`**：选填，未填时读取环境变量 `DEFAULT_AUTHOR`（默认为空字符串）。

---

## 开发与测试命令

```bash
npm run test        # 运行 Node 内置自动化测试
npx tsc --noEmit    # TypeScript 类型检查
npm run lint        # ESLint 代码检查
npm run build       # Next.js 生产构建
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
