/**
 * 文件职责：API Key 安全生成、SHA-256 哈希、脱敏序列化与统一鉴权校验工具库。
 * 鉴权顺序：1) 匹配数据库中 isActive=true 且未过期的 ApiKey（命中则异步更新 lastUsedAt）；
 * 2) 向下兼容常量时间比对环境变量 MCP_API_KEY；3) 两者均未命中或未配置时默认拒绝访问。
 */
import crypto from "crypto";
import { prisma } from "./prisma";
import { constantTimeCompare } from "./auth";

/** 生成 API Key 的统一前缀标识 */
export const API_KEY_PREFIX = "wp_live_";

/** 列表展示保留的脱敏明文前缀长度（例如 wp_live_ab12cd34） */
export const API_KEY_DISPLAY_PREFIX_LENGTH = 16;

/**
 * 数据库 ApiKey 记录的最小鉴权视图。
 */
export interface ApiKeyAuthRecord {
  /** 主键 ID */
  id: string;
  /** 用途名称 */
  name: string;
  /** 明文前缀（脱敏展示用） */
  keyPrefix: string;
  /** SHA-256 十六进制哈希 */
  keyHash: string;
  /** 是否处于启用状态 */
  isActive: boolean;
  /** 最近一次使用时间 */
  lastUsedAt: Date | null;
  /** 过期时间（null 表示永不过期） */
  expiresAt: Date | null;
  /** 创建时间 */
  createdAt: Date;
  /** 更新时间 */
  updatedAt: Date;
}

/**
 * 面向前端与管理接口的安全脱敏 API Key 对象（严禁包含 keyHash 或历史明文）。
 */
export interface SafeApiKeyItem {
  /** 主键 ID */
  id: string;
  /** 用途名称 */
  name: string;
  /** 前 16 位脱敏明文前缀（如 wp_live_ab12cd34） */
  keyPrefix: string;
  /** 是否启用 */
  isActive: boolean;
  /** 是否已过期 */
  isExpired: boolean;
  /** 最近一次使用时间 ISO 字符串 */
  lastUsedAt: string | null;
  /** 过期时间 ISO 字符串（null 表示永不过期） */
  expiresAt: string | null;
  /** 创建时间 ISO 字符串 */
  createdAt: string;
  /** 更新时间 ISO 字符串 */
  updatedAt: string;
}

/**
 * 生成新 API Key 的返回结构（rawKey 仅在创建当次返回，绝不落库）。
 */
export interface GeneratedApiKey {
  /** 仅返回一次的完整明文 Key */
  rawKey: string;
  /** 脱敏展示前缀（前 16 位） */
  keyPrefix: string;
  /** 落库存储的 SHA-256 hex 哈希 */
  keyHash: string;
}

/**
 * API Key 校验详细结果。
 */
export interface ApiKeyVerificationResult {
  /** 是否校验通过 */
  valid: boolean;
  /** 命中来源：database（数据库管理密钥）或 env（MCP_API_KEY 兼容变量） */
  source?: "database" | "env";
  /** 命中的数据库 ApiKey 记录 ID（仅 source === "database" 时存在） */
  apiKeyId?: string;
}

/**
 * 可注入依赖接口（便于单元测试隔离数据库与时钟）。
 */
export interface VerifyApiKeyDeps {
  /** 按 keyHash 查询数据库记录 */
  findByHash?: (keyHash: string) => Promise<ApiKeyAuthRecord | null>;
  /** 轻量更新指定 ApiKey 的 lastUsedAt */
  touchLastUsedAt?: (id: string, usedAt: Date) => Promise<void>;
  /** 读取兼容环境变量 MCP_API_KEY */
  getEnvApiKey?: () => string;
  /** 当前时间提供者 */
  now?: () => Date;
}

/**
 * 从请求头或原始字符串中提取纯 API Key（自动剥离 Bearer 前缀与首尾空白）。
 * @param rawHeaderOrKey 原始密钥或 Authorization 请求头
 * @returns 清洗后的纯密钥字符串
 */
export function extractRawApiKey(rawHeaderOrKey?: string | null): string {
  if (!rawHeaderOrKey || typeof rawHeaderOrKey !== "string") {
    return "";
  }
  return rawHeaderOrKey.replace(/^Bearer\s+/i, "").trim();
}

/**
 * 计算 API Key 明文的 SHA-256 小写十六进制哈希。
 * @param rawKey API Key 明文
 * @returns 64 位小写 hex 哈希字符串
 */
export function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey, "utf8").digest("hex");
}

/**
 * 安全生成高熵随机 API Key（`wp_live_` + 32 字节随机 hex，共 256 bit 熵）。
 * @returns 包含一次性明文 rawKey、脱敏前缀 keyPrefix 与 SHA-256 哈希 keyHash 的对象
 */
export function generateApiKey(): GeneratedApiKey {
  const randomHex = crypto.randomBytes(32).toString("hex");
  const rawKey = `${API_KEY_PREFIX}${randomHex}`;
  const keyPrefix = rawKey.slice(0, API_KEY_DISPLAY_PREFIX_LENGTH);
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

/**
 * 将数据库 ApiKey 记录序列化为安全白名单对象，严格剔除 keyHash 字段。
 * @param record 数据库 ApiKey 记录
 * @param now 当前时间（用于计算 isExpired）
 * @returns 脱敏后的 API Key 展示对象
 */
export function serializeSafeApiKey(
  record: Omit<ApiKeyAuthRecord, "keyHash"> & { keyHash?: string },
  now: Date = new Date()
): SafeApiKeyItem {
  const isExpired = Boolean(
    record.expiresAt && record.expiresAt.getTime() <= now.getTime()
  );
  return {
    id: record.id,
    name: record.name,
    keyPrefix: record.keyPrefix,
    isActive: record.isActive,
    isExpired,
    lastUsedAt: record.lastUsedAt ? record.lastUsedAt.toISOString() : null,
    expiresAt: record.expiresAt ? record.expiresAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

/**
 * 默认数据库查询实现：按唯一索引 keyHash 查询 ApiKey。
 * 若运行环境尚未配置 DATABASE_URL（如离线单元测试），直接跳过查库返回 null。
 */
async function defaultFindByHash(keyHash: string): Promise<ApiKeyAuthRecord | null> {
  if (!process.env.DATABASE_URL?.trim()) {
    return null;
  }
  return prisma.apiKey.findUnique({
    where: { keyHash },
  });
}

/**
 * 默认数据库写入实现：轻量更新最近使用时间 lastUsedAt。
 */
async function defaultTouchLastUsedAt(id: string, usedAt: Date): Promise<void> {
  await prisma.apiKey.update({
    where: { id },
    data: { lastUsedAt: usedAt },
  });
}

/**
 * 统一校验 API Key 并返回详细判定来源：
 * 1) 优先匹配数据库中 isActive=true 且未过期的 ApiKey，命中则异步更新 lastUsedAt；
 * 2) 若未命中且环境变量 MCP_API_KEY 非空，执行常量时间比对兼容原有部署；
 * 3) 数据库与环境变量均未配置有效 Key 时默认拒绝（绝不放行）。
 * @param rawKey 请求头中的密钥（支持 Bearer 前缀或纯 Key）
 * @param deps 可选测试注入依赖
 * @returns 详细校验结果
 */
export async function verifyApiKeyDetailed(
  rawKey?: string | null,
  deps: VerifyApiKeyDeps = {}
): Promise<ApiKeyVerificationResult> {
  const cleanKey = extractRawApiKey(rawKey);
  if (!cleanKey) {
    return { valid: false };
  }

  const now = (deps.now ?? (() => new Date()))();
  const findByHash = deps.findByHash ?? defaultFindByHash;
  const touchLastUsedAt = deps.touchLastUsedAt ?? defaultTouchLastUsedAt;

  // 1. 优先校验数据库中的 ApiKey（SHA-256 哈希查找 + 常量时间哈希复验）
  const candidateHash = hashApiKey(cleanKey);
  try {
    const record = await findByHash(candidateHash);
    if (record && constantTimeCompare(candidateHash, record.keyHash)) {
      const notExpired =
        !record.expiresAt || record.expiresAt.getTime() > now.getTime();
      if (record.isActive && notExpired) {
        // 轻量异步更新 lastUsedAt，不阻塞鉴权主路径
        void touchLastUsedAt(record.id, now).catch((err) => {
          console.warn("[ApiKey] 更新 lastUsedAt 失败:", err?.message || err);
        });
        return {
          valid: true,
          source: "database",
          apiKeyId: record.id,
        };
      }
      // 命中了已停用或已过期的数据库 Key，直接拒绝（不降级放行）
      return { valid: false };
    }
  } catch (err: any) {
    // 数据库暂不可用时仅告警，允许继续尝试兼容环境变量 MCP_API_KEY
    console.warn("[ApiKey] 查询数据库校验失败，回退检查环境变量:", err?.message || err);
  }

  // 2. 兼容环境变量 MCP_API_KEY（常量时间比较）
  const envKey = (
    deps.getEnvApiKey ? deps.getEnvApiKey() : process.env.MCP_API_KEY || ""
  ).trim();
  if (envKey && constantTimeCompare(cleanKey, envKey)) {
    return {
      valid: true,
      source: "env",
    };
  }

  // 3. 数据库与环境变量均未匹配有效 Key 时默认拒绝
  return { valid: false };
}

/**
 * 统一校验 API Key 布尔入口。
 * @param rawKey 请求头中的密钥（支持 Bearer 前缀或纯 Key）
 * @param deps 可选测试注入依赖
 * @returns 校验通过返回 true，否则返回 false
 */
export async function verifyApiKey(
  rawKey?: string | null,
  deps: VerifyApiKeyDeps = {}
): Promise<boolean> {
  const result = await verifyApiKeyDetailed(rawKey, deps);
  return result.valid;
}
