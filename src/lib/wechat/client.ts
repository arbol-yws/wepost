import axios from "axios";
import FormData from "form-data";
import { prisma } from "../prisma";

export interface WechatNewsItem {
  title: string;
  author?: string;
  digest?: string;
  content: string;
  content_source_url?: string;
  thumb_media_id: string;
  show_cover_pic?: number;
  need_open_comment?: number;
  only_fans_can_comment?: number;
  url?: string; // 微信线上阅读链接
  thumb_url?: string; // 封面图微信链接
}

export class WechatClient {
  private accountId: string;

  constructor(accountId: string) {
    this.accountId = accountId;
  }

  /**
   * 获取并确保 AccessToken 有效，无需 Redis，使用数据库持久化与时间戳校验
   */
  async getAccessToken(forceRefresh = false): Promise<string> {
    const account = await prisma.wechatAccount.findUnique({
      where: { id: this.accountId },
    });

    if (!account) {
      throw new Error(`找不到微信公众号配置: ${this.accountId}`);
    }

    const now = new Date();
    // 如果 token 存在，且还有超过 5 分钟有效期，且非强制刷新，直接返回
    if (
      !forceRefresh &&
      account.accessToken &&
      account.tokenExpiresAt &&
      account.tokenExpiresAt.getTime() > now.getTime() + 5 * 60 * 1000
    ) {
      return account.accessToken;
    }

    // 凭据模式刷新 Token
    if (account.authType === "direct") {
      if (!account.appid || !account.appsecret) {
        throw new Error("公众号缺少 AppID 或 AppSecret，无法获取 AccessToken");
      }

      const res = await axios.get("https://api.weixin.qq.com/cgi-bin/token", {
        params: {
          grant_type: "client_credential",
          appid: account.appid,
          secret: account.appsecret,
        },
      });

      const data = res.data;
      if (data.errcode && data.errcode !== 0) {
        if (data.errcode === 40164) {
          throw new Error(
            `微信接口 IP 白名单错误: ${data.errmsg}。请在微信公众平台将服务器 IP 添加到白名单。`
          );
        }
        throw new Error(`获取微信 AccessToken 失败 [${data.errcode}]: ${data.errmsg}`);
      }

      const token = data.access_token;
      const expiresIn = data.expires_in || 7200;
      const expiresAt = new Date(Date.now() + (expiresIn - 300) * 1000);

      await prisma.wechatAccount.update({
        where: { id: this.accountId },
        data: {
          accessToken: token,
          tokenExpiresAt: expiresAt,
          authStatus: "active",
        },
      });

      return token;
    } else {
      // 开放平台第三方授权模式占位
      if (!account.authorizerRefreshToken) {
        throw new Error("开放平台模式缺少 authorizer_refresh_token");
      }
      throw new Error("开放平台第三方授权模式暂未配置 Component 凭证");
    }
  }

  /**
   * 获取草稿箱文章列表
   * offset: 起始位置，从0开始
   * count: 获取数量 1~20
   * noContent: 1不返回正文，0返回正文
   */
  async getDraftList(offset = 0, count = 20, noContent = 0) {
    const token = await this.getAccessToken();
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/draft/batchget?access_token=${token}`,
      {
        offset,
        count,
        no_content: noContent,
      }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`获取草稿箱列表失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    return res.data; // { total_count, item_count, item: [{ media_id, update_time, content: { news_item: [] } }] }
  }

  /**
   * 获取已发布图文列表 (freepublish)
   */
  async getPublishedList(offset = 0, count = 20, noContent = 0) {
    const token = await this.getAccessToken();
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/freepublish/batchget?access_token=${token}`,
      {
        offset,
        count,
        no_content: noContent,
      }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`获取已发布图文列表失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    return res.data; // { total_count, item_count, item: [{ article_id, update_time, content: { news_item: [] } }] }
  }

  /**
   * 上传正文中的图片到微信 CDN (不计入素材库配额)
   * 接口: /cgi-bin/media/uploadimg
   * 返回微信专有图片 URL (https://mmbiz.qpic.cn/...)
   */
  async uploadContentImage(imageBuffer: Buffer, filename = "image.png"): Promise<string> {
    const token = await this.getAccessToken();
    const form = new FormData();
    form.append("media", imageBuffer, { filename });

    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${token}`,
      form,
      {
        headers: form.getHeaders(),
      }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`上传正文图片到微信失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    if (!res.data.url) {
      throw new Error(`微信未返回图片 URL: ${JSON.stringify(res.data)}`);
    }

    return res.data.url;
  }

  /**
   * 上传图文封面永久素材，获取 thumb_media_id
   * 接口: /cgi-bin/material/add_material?type=image
   */
  async uploadThumbMaterial(
    imageBuffer: Buffer,
    filename = "cover.jpg"
  ): Promise<{ mediaId: string; url: string }> {
    const token = await this.getAccessToken();
    const form = new FormData();
    form.append("media", imageBuffer, { filename });

    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${token}&type=image`,
      form,
      {
        headers: form.getHeaders(),
      }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`上传封面图素材失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    return {
      mediaId: res.data.media_id,
      url: res.data.url,
    };
  }

  /**
   * 推送图文到微信公众号草稿箱
   * 接口: /cgi-bin/draft/add
   */
  async addDraft(articles: WechatNewsItem[]): Promise<string> {
    const token = await this.getAccessToken();
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
      {
        articles,
      }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`推送到草稿箱失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    return res.data.media_id;
  }

  /**
   * 发布草稿 (freepublish/submit)
   */
  async submitPublish(mediaId: string): Promise<{ publishId: string }> {
    const token = await this.getAccessToken();
    const res = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/freepublish/submit?access_token=${token}`,
      {
        media_id: mediaId,
      }
    );

    if (res.data.errcode && res.data.errcode !== 0) {
      throw new Error(`发布草稿失败 [${res.data.errcode}]: ${res.data.errmsg}`);
    }

    return {
      publishId: res.data.publish_id,
    };
  }
}
