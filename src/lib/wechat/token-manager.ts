/**
 * 文件职责：提供 Web 与 MCP 共享的微信 AccessToken 管理器（优先调用 stable_token、进程内并发去重锁）、
 * 微信接口统一超时与 40001/40014/42001 自动强刷重试 1 次机制，以及发布状态码完整映射。
 */
import axios from "axios";
import { prisma } from "../prisma";

/** 微信 JSON 接口默认超时时间（单位：毫秒，15 秒） */
export const WECHAT_JSON_TIMEOUT_MS = 15_000;

/** 微信多媒体上传接口默认超时时间（单位：毫秒，30 秒） */
export const WECHAT_UPLOAD_TIMEOUT_MS = 30_000;

/** 触发自动强刷 AccessToken 并重试 1 次的微信错误码集合 */
export const TOKEN_INVALID_ERRCODES = new Set<number>([40001, 40014, 42001]);

/** 表示微信草稿/素材不存在、可降级重新新建草稿的错误码集合 */
export const DRAFT_NOT_FOUND_ERRCODES = new Set<number>([40007, 45009, 53402]);

/** Token 提前刷新缓冲窗口（单位：毫秒，提前 5 分钟刷新） */
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;

/**
 * 微信开放接口业务错误类型，携带微信 errcode 与 errmsg 便于精确错误分级与重试判断。
 */
export class WechatApiError extends Error {
  /** 微信接口返回的错误码 */
  public readonly errcode: number;
  /** 微信接口返回的原始错误消息 */
  public readonly errmsg: string;

  /**
   * 构造微信业务错误实例。
   * @param action 描述当前调用的微信业务操作
   * @param errcode 微信返回的错误码
   * @param errmsg 微信返回的错误信息
   */
  constructor(action: string, errcode: number, errmsg: string) {
    const message =
      errcode === 40164
        ? `${action}失败 [40164]: ${errmsg}。请在微信公众平台将服务器出口 IP 添加到 IP 白名单。`
        : `${action}失败 [${errcode}]: ${errmsg}`;
    super(message);
    this.name = "WechatApiError";
    this.errcode = errcode;
    this.errmsg = errmsg;
  }
}

/**
 * 获取 AccessToken 所需的账号凭证快照。
 */
export interface TokenAccountRecord {
  /** 数据库账号主键 ID */
  id: string;
  /** 微信开发者 AppID */
  appid: string;
  /** 微信开发者 AppSecret */
  appsecret: string | null;
  /** 授权模式（direct | component） */
  authType: string;
  /** 第三方刷新令牌 */
  authorizerRefreshToken?: string | null;
  /** 当前数据库缓存的 AccessToken */
  accessToken: string | null;
  /** 当前缓存 Token 的过期时间 */
  tokenExpiresAt: Date | null;
}

/**
 * Token 管理器外部依赖接口（默认使用 Prisma 与 axios，单元测试可注入 mock）。
 */
export interface TokenManagerDeps {
  /** 根据 appid 查询账号记录 */
  findAccountByAppid?: (appid: string) => Promise<TokenAccountRecord | null>;
  /** 将新 Token 与过期时间回写数据库 */
  saveAccountToken?: (accountId: string, token: string, expiresAt: Date) => Promise<void>;
  /** 调用微信 stable_token 接口换取新 Token */
  requestStableToken?: (
    appid: string,
    secret: string,
    forceRefresh: boolean
  ) => Promise<{ access_token?: string; expires_in?: number; errcode?: number; errmsg?: string }>;
}

/**
 * 微信 freepublish/get 发布状态码映射结果。
 */
export interface PublishStatusMapping {
  /** 面向用户与日志的中文状态描述 */
  statusDesc: string;
  /** 本地 Article.syncStatus 应回写的状态值 */
  syncStatus: "published" | "publishing" | "failed";
  /** 是否已到达终态（不再轮询） */
  isTerminal: boolean;
  /** 失败或异常状态下的错误原因说明（成功或进行中为 null） */
  errorMessage: string | null;
}

/** 进程内按 appid 维度的 AccessToken 刷新去重锁，避免并发请求同时刷爆微信配额 */
const inFlightTokenRefreshes = new Map<string, Promise<string>>();

/**
 * 判断错误对象是否为微信 Token 失效类错误（40001 / 40014 / 42001）。
 * @param err 捕获的异常对象
 * @returns 属于 Token 失效错误返回 true
 */
export function isTokenInvalidError(err: unknown): boolean {
  return err instanceof WechatApiError && TOKEN_INVALID_ERRCODES.has(err.errcode);
}

/**
 * 判断错误对象是否为草稿不存在/media_id 失效类错误（用于 draft/update 降级新建）。
 * @param err 捕获的异常对象
 * @returns 属于草稿不存在错误返回 true
 */
export function isDraftNotFoundError(err: unknown): boolean {
  return err instanceof WechatApiError && DRAFT_NOT_FOUND_ERRCODES.has(err.errcode);
}

/**
 * 校验微信接口响应体中的 errcode；若非 0 则抛出标准 WechatApiError。
 * @param action 当前操作名称
 * @param data 微信接口响应数据对象
 */
export function assertWechatResponseOk(action: string, data: any): void {
  if (data && typeof data.errcode === "number" && data.errcode !== 0) {
    throw new WechatApiError(action, data.errcode, String(data.errmsg || "未知微信错误"));
  }
}

/**
 * 默认的微信 stable_token 请求实现（优先使用官方推荐稳定版接口 POST /cgi-bin/stable_token）。
 * @param appid 公众号 AppID
 * @param secret 公众号 AppSecret
 * @param forceRefresh 是否要求微信强制刷新（仅在 40001 重试时为 true）
 * @returns 微信接口原始响应体
 */
async function defaultRequestStableToken(
  appid: string,
  secret: string,
  forceRefresh: boolean
): Promise<{ access_token?: string; expires_in?: number; errcode?: number; errmsg?: string }> {
  const res = await axios.post(
    "https://api.weixin.qq.com/cgi-bin/stable_token",
    {
      grant_type: "client_credential",
      appid,
      secret,
      force_refresh: forceRefresh,
    },
    {
      timeout: WECHAT_JSON_TIMEOUT_MS,
    }
  );
  return res.data;
}

/**
 * 获取并确保指定公众号的 AccessToken 有效。
 * 特性：
 * 1. 非强制刷新时优先复用数据库中剩余有效期 > 5 分钟的 Token；
 * 2. 并发刷新通过进程内 Map<appid, Promise<string>> 去重锁合并为单次微信请求；
 * 3. 优先调用微信 stable_token 接口并持久化回写数据库。
 * @param appid 目标公众号 AppID
 * @param options 刷新选项（forceRefresh / 备用 secret / 可注入依赖）
 * @returns 可用的微信 AccessToken
 */
export async function getSharedAccessToken(
  appid: string,
  options: {
    /** 是否忽略本地缓存强制向微信刷新 */
    forceRefresh?: boolean;
    /** 若数据库缺少 appsecret 时可选的兜底密钥（如来自本地配置文件） */
    fallbackSecret?: string;
    /** 依赖注入（单元测试使用） */
    deps?: TokenManagerDeps;
  } = {}
): Promise<string> {
  const forceRefresh = Boolean(options.forceRefresh);
  const findAccountByAppid =
    options.deps?.findAccountByAppid ??
    ((targetAppid: string) =>
      prisma.wechatAccount.findUnique({ where: { appid: targetAppid } }));
  const saveAccountToken =
    options.deps?.saveAccountToken ??
    (async (accountId: string, token: string, expiresAt: Date) => {
      await prisma.wechatAccount.update({
        where: { id: accountId },
        data: {
          accessToken: token,
          tokenExpiresAt: expiresAt,
          authStatus: "active",
        },
      });
    });
  const requestStableToken = options.deps?.requestStableToken ?? defaultRequestStableToken;

  const account = await findAccountByAppid(appid);
  if (!account) {
    throw new Error(`找不到 AppID [${appid}] 对应的微信公众号配置`);
  }

  const nowMs = Date.now();
  if (
    !forceRefresh &&
    account.accessToken &&
    account.tokenExpiresAt &&
    account.tokenExpiresAt.getTime() > nowMs + TOKEN_REFRESH_BUFFER_MS
  ) {
    return account.accessToken;
  }

  // 若已有同一 appid 的刷新任务在飞，直接复用同一个 Promise 实现并发去重
  const lockKey = forceRefresh ? `${appid}:force` : appid;
  const existingRefresh = inFlightTokenRefreshes.get(lockKey);
  if (existingRefresh) {
    return existingRefresh;
  }

  const refreshPromise = (async () => {
    if (account.authType !== "direct") {
      if (!account.authorizerRefreshToken) {
        throw new Error("开放平台模式缺少 authorizer_refresh_token");
      }
      throw new Error("开放平台第三方授权模式暂未配置 Component 凭证");
    }

    const secret = account.appsecret || options.fallbackSecret;
    if (!secret) {
      throw new Error(`公众号 [${appid}] 缺少 AppSecret，无法获取 AccessToken`);
    }

    const data = await requestStableToken(appid, secret, forceRefresh);
    assertWechatResponseOk("获取微信 AccessToken", data);

    if (!data.access_token) {
      throw new Error("微信 stable_token 接口未返回有效 access_token");
    }

    const expiresIn = data.expires_in || 7200;
    const expiresAt = new Date(Date.now() + Math.max(60, expiresIn - 300) * 1000);
    await saveAccountToken(account.id, data.access_token, expiresAt);

    return data.access_token;
  })().finally(() => {
    inFlightTokenRefreshes.delete(lockKey);
  });

  inFlightTokenRefreshes.set(lockKey, refreshPromise);
  return refreshPromise;
}

/**
 * 清除指定 appid 的进程内刷新锁（如修改 AppSecret 或测试重置时调用）。
 * @param appid 可选指定 appid；不传则清空全部锁
 */
export function clearTokenRefreshLocks(appid?: string): void {
  if (appid) {
    inFlightTokenRefreshes.delete(appid);
    inFlightTokenRefreshes.delete(`${appid}:force`);
  } else {
    inFlightTokenRefreshes.clear();
  }
}

/**
 * 执行带 Token 自动失效重试的微信接口请求。
 * 若首次调用返回 40001 / 40014 / 42001，自动强制刷新 AccessToken 并重试 1 次。
 * @param getToken 根据 forceRefresh 获取 AccessToken 的回调
 * @param executor 使用 AccessToken 执行实际微信请求的回调
 * @returns 微信请求返回结果
 */
export async function executeWithTokenRetry<T>(
  getToken: (forceRefresh: boolean) => Promise<string>,
  executor: (accessToken: string) => Promise<T>
): Promise<T> {
  const token = await getToken(false);
  try {
    return await executor(token);
  } catch (err) {
    if (!isTokenInvalidError(err)) {
      throw err;
    }
    // 命中 40001 / 40014 / 42001，强制刷新 Token 并严格仅重试 1 次
    const refreshedToken = await getToken(true);
    return executor(refreshedToken);
  }
}

/**
 * 将微信 `freepublish/get` 返回的 `publish_status`（0~6）映射为中文状态说明与本地文章状态。
 * - 0: 发布成功 -> published
 * - 1: 发布中 -> publishing
 * - 2: 原创失败 -> failed
 * - 3: 常规失败 -> failed
 * - 4: 平台审核不通过 -> failed
 * - 5: 成功后用户删除所有文章 -> failed
 * - 6: 成功后系统封禁所有文章 -> failed
 * @param status 微信接口返回的 publish_status 数值
 * @returns 状态描述、本地 syncStatus 及错误原因映射
 */
export function mapWechatPublishStatus(status: number): PublishStatusMapping {
  switch (status) {
    case 0:
      return {
        statusDesc: "发布成功",
        syncStatus: "published",
        isTerminal: true,
        errorMessage: null,
      };
    case 1:
      return {
        statusDesc: "正在发布审核中",
        syncStatus: "publishing",
        isTerminal: false,
        errorMessage: null,
      };
    case 2:
      return {
        statusDesc: "发布失败：原创校验未通过",
        syncStatus: "failed",
        isTerminal: true,
        errorMessage: "发布失败：原创校验未通过",
      };
    case 3:
      return {
        statusDesc: "发布失败：常规校验未通过",
        syncStatus: "failed",
        isTerminal: true,
        errorMessage: "发布失败：常规校验未通过",
      };
    case 4:
      return {
        statusDesc: "发布失败：平台审核不通过",
        syncStatus: "failed",
        isTerminal: true,
        errorMessage: "发布失败：平台审核不通过",
      };
    case 5:
      return {
        statusDesc: "发布成功后用户已删除",
        syncStatus: "failed",
        isTerminal: true,
        errorMessage: "发布成功后用户已删除",
      };
    case 6:
      return {
        statusDesc: "发布成功后已被系统封禁",
        syncStatus: "failed",
        isTerminal: true,
        errorMessage: "发布成功后已被系统封禁",
      };
    default:
      return {
        statusDesc: `未知发布状态 (${status})`,
        syncStatus: "publishing",
        isTerminal: false,
        errorMessage: null,
      };
  }
}
