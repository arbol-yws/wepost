# WePost - 微信公众号自动发布与草稿箱 MCP 服务

基于 Next.js 14 + TypeScript + Tailwind CSS + Prisma + PostgreSQL 构建，提供微信公众号多账号管理、图文排版转链，以及**官方最新标准的 Model Context Protocol (MCP) Streamable HTTP 草稿箱服务**。

---

## 🌟 核心功能一览

1. **官方最新 Streamable HTTP 协议支持 (2025-11-25 规范)**：
   - 首选推荐协议：**Streamable HTTP (`/mcp`)**，支持单端点双向流式与高效传输；
   - 同时向下兼容传统 **HTTP+SSE 模式 (`/sse` + `/message`)**；
   - 暴露 5 大标准工具：`create_draft`、`list_drafts`、`get_draft`、`update_draft`、`delete_draft`；
   - 采用 50 位强加密随机 API Key 鉴权。
2. **多账号管理后台**：
   - 支持开发者凭据模式（AppID + AppSecret），配置直接持久化，支持多账号平滑切换；
   - 内置固定管理员密码访问控制。
3. **正文图片自动转链与防盗链规避**：
   - 扫描 Markdown / HTML 正文中的所有外链及本地图片，调用 `media/uploadimg` 并发转存至微信官方 CDN（`mmbiz.qpic.cn`）；
   - 封面图自动调用 `media/upload` 获取 `thumb_media_id`，带 2.5 天有效期智能复用缓存；
   - 支持服务器本地图片专属存放目录 `/data/wepost/images/`。
4. **移动端优雅排版自动内联**：
   - 自动将样式内嵌到 HTML 标签属性中，解决公众号不支持外链 CSS 的痛点。

---

## 🤖 MCP 接入指南 (Streamable HTTP 推荐)

### 1. 服务连接信息

| 配置项 | 参数值 | 说明 |
| :--- | :--- | :--- |
| **Streamable HTTP 端点** | **`https://your-domain.com/mcp`** | **首选推荐 (最新标准，支持 POST / GET / DELETE)** |
| **HTTP+SSE 端点** | `https://your-domain.com/sse` | 兼容旧版客户端 (GET 连接，POST `/message`) |
| **API Key (32位+随机串)** | **`sk_wepost_your_api_key_here`** | 请求头 `Authorization: Bearer <key>` |
| **健康检测** | `https://your-domain.com/health` | 直接 GET 探测服务状态 |

### 2. 客户端配置示例

#### Streamable HTTP 客户端配置（如 Cursor / Claude Desktop / 现代 MCP 客户端）：

```json
{
  "mcpServers": {
    "wechat-draft": {
      "type": "streamable-http",
      "url": "https://your-domain.com/mcp",
      "headers": {
        "Authorization": "Bearer sk_wepost_your_api_key_here"
      }
    }
  }
}
```

*注：若使用 SSE 客户端：*
```json
{
  "mcpServers": {
    "wechat-draft": {
      "type": "sse",
      "url": "https://your-domain.com/sse",
      "headers": {
        "Authorization": "Bearer sk_wepost_your_api_key_here"
      }
    }
  }
}
```

---

## 🛠️ MCP 工具清单与接口规范

| 工具名称 | 功能说明 | 对应微信官方接口 | 必填参数 |
| :--- | :--- | :--- | :--- |
| **`create_draft`** | 新建普通图文草稿（自动转链正文图与封面素材） | `draft/add` | `appid`, `title`, `content`, `cover_image` |
| **`create_newspic_draft`** | 新建小绿书/贴图（图片消息）草稿 | `draft/add (newspic)` | `appid`, `title`, `content`, `images` |
| **`push_draft_to_wechat`** | 将本地暂存的草稿（local）推送到微信草稿箱 | `draft/add` | `appid`, `local_id` |
| **`publish_draft`** | 正式发布草稿（支持发表与群发两种模式） | `freepublish/submit` / `message/mass/sendall` | `appid`, (`media_id` 或 `local_id`) |
| **`get_publish_status`** | 查询发表任务进度与线上永久公开链接 | `freepublish/get` | `appid`, `publish_id` |
| **`list_drafts`** | 分页列出公众号草稿箱 | `draft/batchget` | `appid`, (`offset`, `count`) |
| **`get_draft`** | 读取单篇草稿完整内容 | `draft/get` | `appid`, `media_id` |
| **`update_draft`** | 整篇更新草稿（图片自动去重） | `draft/update` | `appid`, `media_id`, `title`, `content`, `cover_image` |
| **`delete_draft`** | 从草稿箱中彻底删除草稿 | `draft/delete` | `appid`, `media_id` |

### 入参关键说明：
- `content`：支持 **Markdown** 或 **HTML** 格式，服务自动完成微信样式内联化渲染。
- `cover_image`：支持公网图片 URL 或服务器本地图片路径（可直接存入 `/data/wepost/images/`）。
- `digest`：选填。不填时服务自动提取正文前 120 字纯文本。
- `author`：选填，默认署名“社长”。
- `content_images`：选填数组。支持按顺序映射占位符（如 `{{image_1}}` 或 `[图片1]`）。
