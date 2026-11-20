import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ErrorCode,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { WeChatService } from "./wechat";

export function registerMcpTools(server: Server) {
  const wechat = WeChatService.getInstance();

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
                description: "封面图。本地文件路径、图片公网 URL、Base64 或已有微信 media_id",
              },
              digest: {
                type: "string",
                description: "文章摘要。不填则服务自动从正文截取前 120 字",
              },
              author: {
                type: "string",
                description: "作者署名，默认为'社长'",
              },
              content_images: {
                type: "array",
                items: { type: "string" },
                description:
                  "正文图片列表（本地文件路径或 URL），按在正文中的出现顺序排列",
              },
              only_local: {
                type: "boolean",
                description:
                  "是否仅保存至本地管理后台（待推送状态），默认为 false。设为 true 时不直推微信，可后续在后台人工预览确认或通过 push_draft_to_wechat 工具推送",
                default: false,
              },
            },
            required: ["appid", "title", "content", "cover_image"],
          },
        },
        {
          name: "create_newspic_draft",
          description:
            "创建微信公众号小绿书/贴图（图片消息 newspic）草稿。类似小红书图文笔记，支持1~20张图片流式展示（首张自动为封面）及纯文本正文。支持 only_local: true 仅保存本地待推送",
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
                  "图片列表（1~20张，支持本地文件路径、公网 URL、Base64 或已有微信 media_id，第一张自动作为封面图）",
              },
              author: {
                type: "string",
                description: "作者署名，默认为'社长'",
              },
              only_local: {
                type: "boolean",
                description:
                  "是否仅保存至本地管理后台（待推送状态），默认为 false。设为 true 时不直推微信，可在 Web 管理后台预览确认后再推送",
                default: false,
              },
            },
            required: ["appid", "title", "content", "images"],
          },
        },
        {
          name: "push_draft_to_wechat",
          description: "将已保存在本地数据库中的草稿（处于 local 状态）正式推送到微信公众号官方草稿箱",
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
                description: "可选正文图片列表（本地文件路径或 URL），用于替换占位符",
              },
            },
            required: ["appid", "local_id"],
          },
        },
        {
          name: "list_drafts",
          description: "列出目标公众号的草稿列表（分页拉取）",
          inputSchema: {
            type: "object",
            properties: {
              appid: {
                type: "string",
                description: "目标公众号的 AppID",
              },
              offset: {
                type: "integer",
                description: "偏移量，默认 0",
                default: 0,
              },
              count: {
                type: "integer",
                description: "返回数量，默认 20，微信接口上限 20",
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
                description: "更新后的封面图（本地路径或 URL）",
              },
              digest: {
                type: "string",
                description: "文章摘要，不填自动截取正文前120字",
              },
              author: {
                type: "string",
                description: "作者署名，默认为'社长'",
              },
              content_images: {
                type: "array",
                items: { type: "string" },
                description: "正文图片列表（本地文件路径或 URL）",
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
            "将草稿箱中的文章正式发布到微信公众号。支持两种模式：1. 'publish'（发表模式，默认）：不消耗群发配额，无手机强提醒，生成永久公开阅读链接并在公众号主页展示；2. 'mass_send'（群发模式）：向全部关注者推送微信手机通知强提醒，占用公众号每日/月群发配额（订阅号每天限1次，服务号每月限4次）。支持传入 media_id 或 local_id。",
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
                  "发布类型：'publish' 为发表模式（默认，不消耗群发配额，生成永久公开链接并在公众号主页展示）；'mass_send' 为群发模式（向所有粉丝发送微信强通知，消耗群发配额）",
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
            "查询发表（freepublish）任务的审核下发状态，并在发布成功后返回官方永久公开访问长效链接（article_url）",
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
                description: "可选，更新公众号的开发者密钥 AppSecret",
              },
              originalId: {
                type: "string",
                description: "可选，公众号微信原始ID（gh_开头）",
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

  // 处理工具调用
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    if (!args) {
      throw new McpError(ErrorCode.InvalidParams, "缺少调用参数 arguments");
    }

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
          const { appid, title, content, cover_image, digest, author, content_images, only_local } = args as any;
          if (!appid || !title || !content || !cover_image) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid, title, content, cover_image");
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
          const { appid, title, content, images, author, only_local } = args as any;
          if (!appid || !title || !content || !images) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid, title, content, images");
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
          const { appid, local_id, content_images } = args as any;
          if (!appid || !local_id) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid, local_id");
          }

          const res = await wechat.pushDraftToWechat({
            appid,
            local_id,
            content_images,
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
          const { appid, offset, count } = args as any;
          if (!appid) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid");
          }

          const res = await wechat.listDrafts({ appid, offset, count });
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
          const { appid, media_id } = args as any;
          if (!appid || !media_id) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid, media_id");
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
          const { appid, media_id, title, content, cover_image, digest, author, content_images } = args as any;
          if (!appid || !media_id || !title || !content || !cover_image) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid, media_id, title, content, cover_image");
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
          });

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  success: true,
                  message: "草稿更新成功",
                  media_id: res.media_id,
                }, null, 2),
              },
            ],
          };
        }

        case "delete_draft": {
          const { appid, media_id } = args as any;
          if (!appid || !media_id) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid, media_id");
          }

          const res = await wechat.deleteDraft({ appid, media_id });
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  success: true,
                  message: "草稿已成功从草稿箱删除",
                  media_id: res.media_id,
                }, null, 2),
              },
            ],
          };
        }

        case "publish_draft": {
          const { appid, media_id, local_id, publish_type, send_ignore_reprint } = args as any;
          if (!appid) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid");
          }
          if (!media_id && !local_id) {
            throw new McpError(ErrorCode.InvalidParams, "必须提供 media_id 或 local_id 之一");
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
          const { appid, publish_id } = args as any;
          if (!appid || !publish_id) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid, publish_id");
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
          const { appid, name, appsecret, originalId, accountType } = args as any;
          if (!appid) {
            throw new McpError(ErrorCode.InvalidParams, "缺少必填参数: appid");
          }

          const res = await wechat.updateAccount({
            appid,
            name,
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
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `[微信接口错误]: ${err.message || String(err)}`,
          },
        ],
      };
    }
  });
}
