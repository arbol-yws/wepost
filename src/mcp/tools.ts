/**
 * 文件职责：注册并分发微信公众号草稿箱 MCP 工具清单（ListTools / CallTool），
 * 兼容无参工具调用（如 list_accounts），校验分页上下界参数并透传图片容错开关。
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ErrorCode,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { WeChatService } from "./wechat";

/**
 * 校验 MCP `list_drafts` 的分页参数（offset >= 0 且 1 <= count <= 20 的整数）。
 * @param rawOffset 原始偏移量参数
 * @param rawCount 原始分页数量参数
 * @returns 校验通过的 `{ offset, count }`
 */
export function validateListDraftsPagination(
  rawOffset?: unknown,
  rawCount?: unknown
): { offset: number; count: number } {
  const offset = rawOffset === undefined ? 0 : Number(rawOffset);
  const count = rawCount === undefined ? 20 : Number(rawCount);

  if (!Number.isInteger(offset) || offset < 0) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `参数 offset 非法：必须为大于等于 0 的整数（当前值: ${String(rawOffset)}）`
    );
  }

  if (!Number.isInteger(count) || count < 1 || count > 20) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `参数 count 非法：必须为 1 到 20 之间的整数（当前值: ${String(rawCount)}）`
    );
  }

  return { offset, count };
}

/**
 * 向 MCP Server 注册所有微信公众号草稿与发布管理工具及其请求处理器。
 * @param server MCP Server 实例
 * @param wechatService 可选注入的 WeChatService 实例（默认使用全局单例，便于单元测试）
 */
export function registerMcpTools(
  server: Server,
  wechatService: WeChatService = WeChatService.getInstance()
) {
  const wechat = wechatService;

  // 注册工具清单
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: [
        {
          name: "list_accounts",
          description:
            "获取系统当前已配置/已授权的微信公众号列表（包含账号名称、AppID 及授权状态），帮助选择目标公众号",
          inputSchema: {
            type: "object",
            properties: {},
          },
        },
        {
          name: "create_draft",
          description:
            "创建微信公众号草稿。自动处理封面永久素材上传与正文图片转链（media/uploadimg），支持 Markdown 与 HTML 正文，未填摘要自动截取前120字。支持 only_local: true 仅保存本地待推送",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID，本次操作针对该公众号",
              },
              title: {
                type: "string",
                description: "文章标题",
              },
              content: {
                type: "string",
                description: "正文内容。支持 Markdown 或 HTML 格式",
              },
              cover_image: {
                type: "string",
                description: "封面图。白名单目录本地文件路径、公网图片 URL、Base64 或已有微信 media_id",
              },
              digest: {
                type: "string",
                description: "文章摘要。不填则服务自动从正文截取前 120 字",
              },
              author: {
                type: "string",
                description: "作者署名（可选，留空时读取环境变量 DEFAULT_AUTHOR，未设置则为空）",
              },
              content_images: {
                type: "array",
                items: { type: "string" },
                description:
                  "正文图片列表（白名单目录本地文件路径或公网 URL），按在正文中的出现顺序排列",
              },
              only_local: {
                type: "boolean",
                description:
                  "是否仅保存至本地管理后台（待推送状态），默认为 false。设为 true 时不调用微信接口，可后续通过 push_draft_to_wechat 推送",
                default: false,
              },
              ignore_image_errors: {
                type: "boolean",
                description:
                  "正文图片转链失败时是否跳过继续推送，默认为 false（默认任一图片失败即中止并报错）",
                default: false,
              },
            },
            required: ["appid", "title", "content", "cover_image"],
          },
        },
        {
          name: "create_newspic_draft",
          description:
            "创建微信公众号小绿书/贴图（图片消息 newspic）草稿。类似小红书图文笔记，支持1~20张图片流式展示（首张自动为封面）及纯文本正文。支持 only_local: true 仅保存本地待推送（延迟至推送时上传素材）",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              title: {
                type: "string",
                description: "小绿书笔记标题（限 32 个字）",
              },
              content: {
                type: "string",
                description: "纯文本正文笔记描述（小红书风格，支持换行、emoji、话题标签，限 1000 字）",
              },
              images: {
                type: "array",
                items: { type: "string" },
                description:
                  "图片列表（1~20张，支持白名单本地文件路径、公网 URL、Base64 或已有微信 media_id，第一张自动作为封面图）",
              },
              author: {
                type: "string",
                description: "作者署名（可选，留空时读取环境变量 DEFAULT_AUTHOR，未设置则为空）",
              },
              only_local: {
                type: "boolean",
                description:
                  "是否仅保存至本地管理后台（待推送状态），默认为 false。设为 true 时不提前上传微信素材，延迟至推送时上传",
                default: false,
              },
            },
            required: ["appid", "title", "content", "images"],
          },
        },
        {
          name: "push_draft_to_wechat",
          description:
            "将已保存在本地数据库中的草稿推送到微信公众号官方草稿箱（已有 mediaId 时优先原地更新）",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              local_id: {
                type: "string",
                description: "本地草稿唯一ID（即 create_draft 返回的 local_id）",
              },
              content_images: {
                type: "array",
                items: { type: "string" },
                description: "可选正文图片列表（白名单本地文件路径或公网 URL），用于替换占位符",
              },
              ignore_image_errors: {
                type: "boolean",
                description:
                  "正文图片转链失败时是否跳过继续推送，默认为 false（默认中止报错）",
                default: false,
              },
            },
            required: ["appid", "local_id"],
          },
        },
        {
          name: "list_drafts",
          description: "列出目标公众号的草稿列表（分页拉取，offset >= 0 且 1 <= count <= 20）",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              offset: {
                type: "integer",
                minimum: 0,
                description: "偏移量，必须 >= 0，默认 0",
                default: 0,
              },
              count: {
                type: "integer",
                minimum: 1,
                maximum: 20,
                description: "返回数量，必须为 1~20，默认 20",
                default: 20,
              },
            },
            required: ["appid"],
          },
        },
        {
          name: "list_published_articles",
          description:
            "增量拉取目标公众号已成功发布的图文文章列表（仅拉取列表元数据与永久公开长效链接 article_url/url，不拉正文详情；offset >= 0 且 1 <= count <= 20，需企业/组织认证公众号权限）",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              offset: {
                type: "integer",
                minimum: 0,
                description: "偏移量，必须 >= 0，默认 0",
                default: 0,
              },
              count: {
                type: "integer",
                minimum: 1,
                maximum: 20,
                description: "返回数量，必须为 1~20，默认 20",
                default: 20,
              },
            },
            required: ["appid"],
          },
        },
        {
          name: "get_draft",
          description: "读取目标公众号的一篇草稿详情",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              media_id: {
                type: "string",
                description: "要读取的草稿 media_id",
              },
            },
            required: ["appid", "media_id"],
          },
        },
        {
          name: "update_draft",
          description:
            "更新公众号草稿（整篇替换）。自动进行图片去重检测，未变化的图片不重复上传",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              media_id: {
                type: "string",
                description: "要修改的草稿 media_id",
              },
              title: {
                type: "string",
                description: "更新后的文章标题",
              },
              content: {
                type: "string",
                description: "更新后的正文内容（Markdown 或 HTML）",
              },
              cover_image: {
                type: "string",
                description: "更新后的封面图（白名单本地路径或公网 URL）",
              },
              digest: {
                type: "string",
                description: "文章摘要，不填自动截取正文前120字",
              },
              author: {
                type: "string",
                description: "作者署名（可选，留空时读取环境变量 DEFAULT_AUTHOR，未设置则为空）",
              },
              content_images: {
                type: "array",
                items: { type: "string" },
                description: "正文图片列表（白名单本地文件路径或公网 URL）",
              },
              ignore_image_errors: {
                type: "boolean",
                description:
                  "正文图片转链失败时是否跳过继续更新，默认为 false（默认中止报错）",
                default: false,
              },
            },
            required: ["appid", "media_id", "title", "content", "cover_image"],
          },
        },
        {
          name: "delete_draft",
          description: "根据 media_id 删除公众号草稿箱中的指定草稿",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              media_id: {
                type: "string",
                description: "要删除的草稿 media_id",
              },
            },
            required: ["appid", "media_id"],
          },
        },
        {
          name: "publish_draft",
          description:
            "将草稿箱中的文章正式发布到微信公众号。支持两种模式：1. 'publish'（发表模式，默认）：不消耗群发配额，无手机强提醒，生成永久公开阅读链接并在公众号主页展示；2. 'mass_send'（群发模式）：向全部关注者推送微信手机通知强提醒，占用公众号每日/月群发配额。支持传入 media_id 或 local_id。",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              media_id: {
                type: "string",
                description: "微信草稿箱 media_id（与 local_id 至少填其一）",
              },
              local_id: {
                type: "string",
                description: "本地草稿唯一ID（若该草稿尚未推送到微信草稿箱，将自动先推送再发布）",
              },
              publish_type: {
                type: "string",
                enum: ["publish", "mass_send"],
                description:
                  "发布类型：'publish' 为发表模式（默认）；'mass_send' 为群发模式",
                default: "publish",
              },
              send_ignore_reprint: {
                type: "integer",
                enum: [0, 1],
                description:
                  "群发模式下遇到原创校验冲突时是否继续发送：0为不发送，1为以分享形式继续发送，默认0",
                default: 0,
              },
            },
            required: ["appid"],
          },
        },
        {
          name: "get_publish_status",
          description:
            "查询发表（freepublish）任务的审核下发状态（覆盖 0~6 全部状态码），发布成功后自动回写文章永久链接与终态",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              publish_id: {
                type: "string",
                description: "publish_draft 返回的发布任务编号 publish_id",
              },
            },
            required: ["appid", "publish_id"],
          },
        },
        {
          name: "update_account",
          description:
            "修改已配置微信公众号的名称（给公众号改名）、开发者密钥 AppSecret 或原始 ID",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              name: {
                type: "string",
                description: "新的公众号显示名称（如：科技观察局）",
              },
              appsecret: {
                type: "string",
                description: "可选，更新公众号的开发者密钥 AppSecret（会自动清空旧缓存 Token）",
              },
              originalId: {
                type: ["string", "null"],
                description: "可选，公众号微信原始ID（gh_开头，传 null 表示清空）",
              },
              accountType: {
                type: "string",
                enum: ["service", "subscription"],
                description: "可选，公众号类型：service 服务号，subscription 订阅号",
              },
            },
            required: ["appid"],
          },
        },
        {
          name: "rename_account",
          description: "给已配置公众号改名（update_account 的便捷别名）",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              name: {
                type: "string",
                description: "新的公众号名称",
              },
            },
            required: ["appid", "name"],
          },
        },
      ],
    };
  });

  // 处理工具调用（兼容客户端省略 arguments 的无参调用，如 list_accounts）
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, any>;

    try {
      switch (name) {
        case "list_accounts":
        case "configuredAccounts":
        case "get_accounts": {
          const accounts = await wechat.listConfiguredAccounts();
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    total: accounts.length,
                    accounts,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "create_draft": {
          const {
            appid,
            title,
            content,
            cover_image,
            digest,
            author,
            content_images,
            only_local,
            ignore_image_errors,
          } = args;
          if (!appid || !title || !content || !cover_image) {
            throw new McpError(
              ErrorCode.InvalidParams,
              "缺少必填参数: appid, title, content, cover_image"
            );
          }

          const res = await wechat.createDraft({
            appid,
            title,
            content,
            cover_image,
            digest,
            author,
            content_images,
            only_local: Boolean(only_local),
            ignore_image_errors: Boolean(ignore_image_errors),
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(res, null, 2),
              },
            ],
          };
        }

        case "create_newspic_draft": {
          const { appid, title, content, images, author, only_local } = args;
          if (!appid || !title || !content || !images) {
            throw new McpError(
              ErrorCode.InvalidParams,
              "缺少必填参数: appid, title, content, images"
            );
          }

          const res = await wechat.createNewspicDraft({
            appid,
            title,
            content,
            images,
            author,
            only_local: Boolean(only_local),
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(res, null, 2),
              },
            ],
          };
        }

        case "push_draft_to_wechat": {
          const { appid, local_id, content_images, ignore_image_errors } = args;
          if (!appid || !local_id) {
            throw new McpError(
              ErrorCode.InvalidParams,
              "缺少必填参数: appid, local_id"
            );
          }

          const res = await wechat.pushDraftToWechat({
            appid,
            local_id,
            content_images,
            ignore_image_errors: Boolean(ignore_image_errors),
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(res, null, 2),
              },
            ],
          };
        }

        case "list_drafts": {
          const { appid, offset, count } = args;
          if (!appid) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid");
          }

          const validated = validateListDraftsPagination(offset, count);
          const res = await wechat.listDrafts({
            appid,
            offset: validated.offset,
            count: validated.count,
          });
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(res, null, 2),
              },
            ],
          };
        }

        case "list_published_articles": {
          const { appid, offset, count } = args;
          if (!appid) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid");
          }

          const validated = validateListDraftsPagination(offset, count);
          const res = await wechat.listPublishedArticles({
            appid,
            offset: validated.offset,
            count: validated.count,
          });
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(res, null, 2),
              },
            ],
          };
        }

        case "get_draft": {
          const { appid, media_id } = args;
          if (!appid || !media_id) {
            throw new McpError(
              ErrorCode.InvalidParams,
              "缺少必填参数: appid, media_id"
            );
          }

          const res = await wechat.getDraft({ appid, media_id });
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(res, null, 2),
              },
            ],
          };
        }

        case "update_draft": {
          const {
            appid,
            media_id,
            title,
            content,
            cover_image,
            digest,
            author,
            content_images,
            ignore_image_errors,
          } = args;
          if (!appid || !media_id || !title || !content || !cover_image) {
            throw new McpError(
              ErrorCode.InvalidParams,
              "缺少必填参数: appid, media_id, title, content, cover_image"
            );
          }

          const res = await wechat.updateDraft({
            appid,
            media_id,
            title,
            content,
            cover_image,
            digest,
            author,
            content_images,
            ignore_image_errors: Boolean(ignore_image_errors),
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    message: "草稿更新成功",
                    media_id: res.media_id,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "delete_draft": {
          const { appid, media_id } = args;
          if (!appid || !media_id) {
            throw new McpError(
              ErrorCode.InvalidParams,
              "缺少必填参数: appid, media_id"
            );
          }

          const res = await wechat.deleteDraft({ appid, media_id });
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    success: true,
                    message: "草稿已成功从草稿箱删除",
                    media_id: res.media_id,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        case "publish_draft": {
          const { appid, media_id, local_id, publish_type, send_ignore_reprint } = args;
          if (!appid) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid");
          }
          if (!media_id && !local_id) {
            throw new McpError(
              ErrorCode.InvalidParams,
              "必须提供 media_id 或 local_id 之一"
            );
          }

          const res = await wechat.publishDraft({
            appid,
            media_id,
            local_id,
            publish_type,
            send_ignore_reprint,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(res, null, 2),
              },
            ],
          };
        }

        case "get_publish_status": {
          const { appid, publish_id } = args;
          if (!appid || !publish_id) {
            throw new McpError(
              ErrorCode.InvalidParams,
              "缺少必填参数: appid, publish_id"
            );
          }

          const res = await wechat.getPublishStatus({ appid, publish_id });
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(res, null, 2),
              },
            ],
          };
        }

        case "update_account":
        case "rename_account": {
          const { appid, name: accountName, appsecret, originalId, accountType } = args;
          if (!appid) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid");
          }

          const res = await wechat.updateAccount({
            appid,
            name: accountName,
            appsecret,
            originalId,
            accountType,
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(res, null, 2),
              },
            ],
          };
        }

        default:
          throw new McpError(ErrorCode.MethodNotFound, `未知工具: ${name}`);
      }
    } catch (err: any) {
      if (err instanceof McpError) {
        throw err;
      }
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `[微信接口错误]: ${err?.message || String(err)}`,
          },
        ],
      };
    }
  });
}
