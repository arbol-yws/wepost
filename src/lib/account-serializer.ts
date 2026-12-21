/**
 * 文件职责：提供微信公众号账号的安全白名单序列化能力，
 * 确保任何接口响应绝不向前端或外部调用方泄露 appsecret、accessToken、authorizerRefreshToken 等敏感凭证。
 */

/**
 * 原始公众号数据库记录结构（可能包含敏感字段）。
 */
export interface RawWechatAccountRecord {
  /** 公众号内部唯一 ID */
  id: string;
  /** 公众号显示名称 */
  name: string;
  /** 公众号原始 ID（如 gh_xxx） */
  originalId?: string | null;
  /** 微信开发者 AppID */
  appid: string;
  /** 微信开发者 AppSecret（敏感字段，序列化时必须剔除） */
  appsecret?: string | null;
  /** 公众号类型（service | subscription） */
  accountType: string;
  /** 公众号头像 URL */
  avatarUrl?: string | null;
  /** 授权模式（direct | component） */
  authType: string;
  /** 第三方开放平台刷新令牌（敏感字段，序列化时必须剔除） */
  authorizerRefreshToken?: string | null;
  /** 缓存的微信接口 AccessToken（敏感字段，序列化时必须剔除） */
  accessToken?: string | null;
  /** AccessToken 过期时间 */
  tokenExpiresAt?: Date | string | null;
  /** 授权状态（active | expired | disabled） */
  authStatus: string;
  /** 公众号主体名称 */
  principalName?: string | null;
  /** 创建时间 */
  createdAt?: Date | string;
  /** 更新时间 */
  updatedAt?: Date | string;
  /** 关联计数（如文章总数） */
  _count?: {
    /** 关联文章数量 */
    articles?: number;
  };
  /** 可选关联文章列表 */
  articles?: unknown[];
}

/**
 * 对外安全序列化后的公众号数据结构（严格白名单，不含任何密钥或令牌）。
 */
export interface SafeWechatAccountDTO {
  /** 公众号内部唯一 ID */
  id: string;
  /** 公众号显示名称 */
  name: string;
  /** 公众号原始 ID */
  originalId: string | null;
  /** 微信开发者 AppID */
  appid: string;
  /** 公众号类型（service | subscription） */
  accountType: string;
  /** 公众号头像 URL */
  avatarUrl: string | null;
  /** 授权模式（direct | component） */
  authType: string;
  /** 授权状态（active | expired | disabled） */
  authStatus: string;
  /** AccessToken 过期时间 */
  tokenExpiresAt: Date | string | null;
  /** 公众号主体名称 */
  principalName: string | null;
  /** 创建时间 */
  createdAt?: Date | string;
  /** 更新时间 */
  updatedAt?: Date | string;
  /** 是否已配置 AppSecret（脱敏布尔标识） */
  hasAppsecret: boolean;
  /** 是否已缓存有效 AccessToken（脱敏布尔标识） */
  hasAccessToken: boolean;
  /** 是否已配置第三方刷新令牌（脱敏布尔标识） */
  hasAuthorizerRefreshToken: boolean;
  /** 可选关联计数 */
  _count?: {
    /** 关联文章数量 */
    articles?: number;
  };
  /** 可选关联文章列表 */
  articles?: unknown[];
}

/**
 * 将单个公众号数据库记录按安全字段白名单序列化，彻底剔除敏感凭据。
 * @param account 原始数据库记录
 * @returns 脱敏后的安全账号 DTO
 */
export function serializeSafeAccount(
  account: RawWechatAccountRecord
): SafeWechatAccountDTO {
  const safe: SafeWechatAccountDTO = {
    id: account.id,
    name: account.name,
    originalId: account.originalId ?? null,
    appid: account.appid,
    accountType: account.accountType,
    avatarUrl: account.avatarUrl ?? null,
    authType: account.authType,
    authStatus: account.authStatus,
    tokenExpiresAt: account.tokenExpiresAt ?? null,
    principalName: account.principalName ?? null,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
    hasAppsecret: Boolean(account.appsecret && account.appsecret.trim().length > 0),
    hasAccessToken: Boolean(account.accessToken && account.accessToken.trim().length > 0),
    hasAuthorizerRefreshToken: Boolean(
      account.authorizerRefreshToken && account.authorizerRefreshToken.trim().length > 0
    ),
  };

  if (account._count !== undefined) {
    safe._count = account._count;
  }
  if (account.articles !== undefined) {
    safe.articles = account.articles;
  }

  return safe;
}

/**
 * 批量将公众号记录数组按安全白名单序列化。
 * @param accounts 原始数据库记录列表
 * @returns 脱敏后的安全账号 DTO 列表
 */
export function serializeSafeAccounts(
  accounts: RawWechatAccountRecord[]
): SafeWechatAccountDTO[] {
  return accounts.map(serializeSafeAccount);
}
