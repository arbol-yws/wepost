/**
 * 文件职责：Web 后台侧微信公众号开放平台 API 客户端，
 * 复用共享 AccessToken 管理器（stable_token + 并发锁）与 40001/40014/42001 自动重试机制，
 * 封装草稿增改查、图片/封面素材上传、发表提交及已发布列表拉取能力。
 */
import axios from "axios";
import FormData from "form-data";
import { prisma } from "../prisma";
import {
  WECHAT_JSON_TIMEOUT_MS,
  WECHAT_UPLOAD_TIMEOUT_MS,
  assertWechatResponseOk,
  executeWithTokenRetry,
  getSharedAccessToken,
} from "./token-manager";

/**
 * 微信公众号普通图文草稿文章条目结构（draft/add 与 draft/update 共用）。
 */
export interface WechatNewsItem {
  /** 文章类型：普通文章为 news（可省略） */
  article_type?: "news";
  /** 文章标题 */
  title: string;
  /** 作者署名 */
  author?: string;
  /** 文章摘要 */
  digest?: string;
  /** 微信排版后的 HTML 正文 */
  content: string;
  /** 原文阅读链接 */
  content_source_url?: string;
  /** 封面图永久素材 media_id */
  thumb_media_id: string;
  /** 是否在正文显示封面图（0/1） */
  show_cover_pic?: number;
  /** 是否打开评论（0/1） */
  need_open_comment?: number;
  /** 是否仅粉丝可评论（0/1） */
  only_fans_can_comment?: number;
  /** 微信线上阅读链接（拉取列表时返回） */
  url?: string;
  /** 微信封面 CDN 链接（拉取列表时返回） */
  thumb_url?: string;
}

/**
 * 微信公众号小绿书/贴图（图片消息 newspic）草稿条目结构。
 */
export interface WechatNewspicItem {
  /** 固定为 newspic */
  article_type: "newspic";
  /** 笔记标题（限 32 字） */
  title: string;
  /** 作者署名 */
  author?: string;
  /** 笔记摘要 */
  digest?: string;
  /** 纯文本正文描述 */
  content: string;
  /** 贴图图片素材列表容器 */
  image_info: {
    /** 1~20 张已上传的永久素材 media_id 列表 */
    image_list: Array<{
      /** 单张图片的永久素材 ID */
      image_media_id: string;
    }>;
  };
  /** 是否打开评论（0/1） */
  need_open_comment?: number;
  /** 是否仅粉丝可评论（0/1） */
  only_fans_can_comment?: number;
}

/** 草稿推送联合类型（兼容普通图文与贴图消息） */
export type WechatDraftPayload = WechatNewsItem | WechatNewspicItem;

/**
 * 单个公众号维度的微信接口客户端封装。
 */
export class WechatClient {
  /** 内部数据库公众号主键 ID */
  private readonly accountId: string;
  /** 缓存的公众号 AppID，避免每次调用重复查询数据库 */
  private cachedAppid: string | null = null;

  /**
   * 创建指定公众号的微信 API 客户端。
   * @param accountId 数据库中 WechatAccount 的主键 ID
   */
  constructor(accountId: string) {
    this.accountId = accountId;
  }

  /**
   * 解析当前 accountId 对应的公众号 AppID。
   * @returns 公众号 AppID 字符串
   */
  private async resolveAppid(): Promise<string> {
    if (this.cachedAppid) {
      return this.cachedAppid;
    }
    const account = await prisma.wechatAccount.findUnique({
      where: { id: this.accountId },
      select: { appid: true },
    });
    if (!account) {
      throw new Error(`找不到微信公众号配置: ${this.accountId}`);
    }
    this.cachedAppid = account.appid;
    return account.appid;
  }

  /**
   * 获取当前公众号有效的 AccessToken（复用共享 stable_token 管理器与并发去重锁）。
   * @param forceRefresh 是否强制刷新 Token
   * @returns 有效的 AccessToken
   */
  async getAccessToken(forceRefresh = false): Promise<string> {
    const appid = await this.resolveAppid();
    return getSharedAccessToken(appid, { forceRefresh });
  }

  /**
   * 执行带 40001/40014/42001 自动强刷 Token 重试 1 次的微信接口调用。
   * @param executor 接收有效 AccessToken 的业务请求回调
   * @returns 微信接口返回结果
   */
  private async callWechat<T>(executor: (token: string) => Promise<T>): Promise<T> {
    return executeWithTokenRetry(
      (forceRefresh) => this.getAccessToken(forceRefresh),
      executor
    );
  }

  /**
   * 分页获取微信公众号草稿箱列表（draft/batchget）。
   * @param offset 起始偏移量（从 0 开始）
   * @param count 单页数量（1~20）
   * @param noContent 1 表示不返回正文，0 表示返回正文
   * @returns 微信草稿箱分页响应数据
   */
  async getDraftList(offset = 0, count = 20, noContent = 0) {
    return this.callWechat(async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/draft/batchget?access_token=${token}`,
        {
          offset,
          count,
          no_content: noContent,
        },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("获取草稿箱列表", res.data);
      return res.data;
    });
  }

  /**
   * 分页获取微信公众号已发布图文列表（freepublish/batchget）。
   * @param offset 起始偏移量（从 0 开始）
   * @param count 单页数量（1~20）
   * @param noContent 1 表示不返回正文仅返回列表元数据与永久链接（默认），0 表示返回正文
   * @returns 微信已发布图文分页响应数据
   */
  async getPublishedList(offset = 0, count = 20, noContent = 1) {
    return this.callWechat(async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/freepublish/batchget?access_token=${token}`,
        {
          offset,
          count,
          no_content: noContent,
        },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      if (res.data?.errcode === 48001) {
        throw new Error(
          "微信官方接口权限不足 [48001: api unauthorized]：该公众号为个人主体或未认证账号，微信官方限制发布能力接口 (freepublish) 仅对企业/组织认证公众号开放。"
        );
      }
      assertWechatResponseOk("获取已发布图文列表", res.data);
      return res.data;
    });
  }

  /**
   * 上传文章正文内嵌图片到微信 CDN（/cgi-bin/media/uploadimg）。
   * 每次尝试均重新构建 FormData，保证 Token 失效重试时上传流可读。
   * @param imageBuffer 图片二进制内容
   * @param filename 文件名
   * @returns 微信专有图片 CDN 地址
   */
  async uploadContentImage(imageBuffer: Buffer, filename = "image.png"): Promise<string> {
    return this.callWechat(async (token) => {
      const form = new FormData();
      form.append("media", imageBuffer, { filename });

      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${token}`,
        form,
        {
          headers: form.getHeaders(),
          timeout: WECHAT_UPLOAD_TIMEOUT_MS,
        }
      );

      assertWechatResponseOk("上传正文图片到微信", res.data);
      if (!res.data.url) {
        throw new Error(`微信未返回图片 URL: ${JSON.stringify(res.data)}`);
      }
      return res.data.url;
    });
  }

  /**
   * 上传图文封面或贴图永久素材（/cgi-bin/material/add_material?type=image）。
   * @param imageBuffer 图片二进制内容
   * @param filename 文件名
   * @returns 永久素材 mediaId 与微信 CDN 链接
   */
  async uploadThumbMaterial(
    imageBuffer: Buffer,
    filename = "cover.jpg"
  ): Promise<{ mediaId: string; url: string }> {
    return this.callWechat(async (token) => {
      const form = new FormData();
      form.append("media", imageBuffer, { filename });

      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${token}&type=image`,
        form,
        {
          headers: form.getHeaders(),
          timeout: WECHAT_UPLOAD_TIMEOUT_MS,
        }
      );

      assertWechatResponseOk("上传封面图素材", res.data);
      const mediaId = res.data.media_id || res.data.thumb_media_id;
      if (!mediaId) {
        throw new Error(`微信未返回封面素材 media_id: ${JSON.stringify(res.data)}`);
      }

      return {
        mediaId,
        url: res.data.url || "",
      };
    });
  }

  /**
   * 新建微信公众号草稿（/cgi-bin/draft/add，兼容普通图文与 newspic 贴图）。
   * @param articles 图文或贴图条目数组
   * @returns 微信返回的草稿 media_id
   */
  async addDraft(articles: WechatDraftPayload[]): Promise<string> {
    return this.callWechat(async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
        { articles },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("推送到草稿箱", res.data);
      return res.data.media_id;
    });
  }

  /**
   * 原地更新已有微信草稿（/cgi-bin/draft/update），避免重复新建冗余草稿。
   * @param mediaId 已有微信草稿 media_id
   * @param article 更新后的单篇图文或贴图结构
   * @param index 多图文草稿中的文章索引（默认 0）
   */
  async updateDraft(
    mediaId: string,
    article: WechatDraftPayload,
    index = 0
  ): Promise<void> {
    await this.callWechat(async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/draft/update?access_token=${token}`,
        {
          media_id: mediaId,
          index,
          articles: article,
        },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("更新微信公众号草稿", res.data);
    });
  }

  /**
   * 提交草稿正式发表任务（/cgi-bin/freepublish/submit）。
   * @param mediaId 待发表的草稿 media_id
   * @returns 微信返回的异步发布任务编号 publishId
   */
  async submitPublish(mediaId: string): Promise<{ publishId: string }> {
    return this.callWechat(async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/freepublish/submit?access_token=${token}`,
        { media_id: mediaId },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("提交草稿发表", res.data);
      return {
        publishId: String(res.data.publish_id),
      };
    });
  }

  /**
   * 查询指定发表任务的审核与发布状态（/cgi-bin/freepublish/get）。
   * @param publishId 发表任务编号
   * @returns 微信发表状态原始响应数据
   */
  async getPublishStatus(publishId: string) {
    return this.callWechat(async (token) => {
      const res = await axios.post(
        `https://api.weixin.qq.com/cgi-bin/freepublish/get?access_token=${token}`,
        { publish_id: publishId },
        { timeout: WECHAT_JSON_TIMEOUT_MS }
      );
      assertWechatResponseOk("查询发表状态", res.data);
      return res.data;
    });
  }
}
