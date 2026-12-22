/**
 * 文件职责：MCP 服务配置管理器，负责加载环境变量与本地配置文件，
 * 强制执行生产环境 MCP_API_KEY fail-fast 检查，彻底禁止空 Key 免鉴权放行，
 * 并使用常量时间比较执行 API Key 鉴权与密钥日志脱敏。
 */
import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { constantTimeCompare, isProductionEnv } from "../lib/auth";
import { verifyApiKey as verifyUnifiedApiKey } from "../lib/api-key";

dotenv.config();

/**
 * 单个公众号静态凭证配置结构。
 */
export interface AccountConfig {
  /** 公众号显示名称（可选） */
  name?: string;
  /** 微信公众号开发者 AppID */
  appid: string;
  /** 微信公众号开发者 AppSecret */
  appsecret: string;
}

/**
 * MCP HTTP 服务全局配置结构。
 */
export interface McpServerConfig {
  /** 服务访问鉴权密钥（生产环境必填） */
  apiKey: string;
  /** HTTP 监听端口 */
  port: number;
  /** HTTP 监听主机地址 */
  host: string;
  /** 允许的 CORS 来源白名单（空数组表示拒绝跨域，["*"] 表示显式放行全部） */
  corsOrigins: string[];
  /** 本地静态配置的公众号列表 */
  accounts: AccountConfig[];
}

/** 配置文件默认搜索路径列表 */
const CONFIG_PATHS = [
  path.resolve(process.cwd(), "config/wechat.json"),
  path.resolve(process.cwd(), "config.json"),
];

/**
 * 对敏感 API Key 执行日志脱敏，仅展示前 4 位前缀与掩码，禁止输出完整明文。
 * @param secret 原始密钥字符串
 * @returns 脱敏展示文本
 */
export function maskApiKey(secret?: string | null): string {
  const trimmed = secret?.trim() || "";
  if (!trimmed) {
    return "(未配置)";
  }
  if (trimmed.length <= 6) {
    return `${trimmed.slice(0, 2)}****`;
  }
  return `${trimmed.slice(0, 4)}****(len:${trimmed.length})`;
}

/**
 * 解析逗号分隔的 MCP_CORS_ORIGIN 环境变量为来源列表。
 * @param raw 原始环境变量字符串
 * @returns 清洗后的来源白名单数组
 */
export function parseCorsOrigins(raw?: string | null): string[] {
  if (!raw || !raw.trim()) {
    return [];
  }
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * 提取 MCP HTTP 请求中的鉴权密钥：默认仅允许请求头（Authorization / X-API-Key / api-key / apikey）；
 * 仅当显式设置环境变量 MCP_ALLOW_QUERY_AUTH=true 时临时兼容 URL Query 参数并记录废弃告警（绝不输出密钥明文）。
 * @param req 包含 headers / query / path 的请求摘要对象
 * @returns 提取到的密钥字符串，未提供则返回 undefined
 */
export function extractMcpAuthKey(req: {
  /** HTTP 请求头字典 */
  headers: Record<string, string | string[] | undefined>;
  /** HTTP 查询参数字典 */
  query?: Record<string, unknown>;
  /** 请求路径（用于脱敏告警日志） */
  path?: string;
}): string | undefined {
  const pickHeader = (name: string): string | undefined => {
    const val = req.headers[name];
    return Array.isArray(val) ? val[0] : val;
  };

  const authHeader =
    pickHeader("authorization") ||
    pickHeader("x-api-key") ||
    pickHeader("api-key") ||
    pickHeader("apikey");

  if (authHeader) {
    return authHeader;
  }

  if (process.env.MCP_ALLOW_QUERY_AUTH === "true") {
    const queryKey =
      (req.query?.apiKey as string | undefined) ||
      (req.query?.api_key as string | undefined) ||
      (req.query?.key as string | undefined) ||
      (req.query?.token as string | undefined);
    if (queryKey) {
      console.warn(
        `[MCP Auth][Deprecation] 检测到 URL Query 方式传递密钥 (path=${req.path || "/"})，当前由 MCP_ALLOW_QUERY_AUTH=true 临时兼容，请尽快迁移至 Authorization/X-API-Key 请求头`
      );
      return queryKey;
    }
  }

  return undefined;
}

/**
 * MCP 服务单例配置管理器。
 */
export class ConfigManager {
  /** 单例实例引用 */
  private static instance: ConfigManager;
  /** 当前已加载的配置快照 */
  private config: McpServerConfig;

  /**
   * 私有构造函数，初始化时读取环境变量与配置文件。
   */
  private constructor() {
    this.config = this.loadConfig();
  }

  /**
   * 获取 ConfigManager 全局单例。
   * @returns 配置管理器实例
   */
  public static getInstance(): ConfigManager {
    if (!ConfigManager.instance) {
      ConfigManager.instance = new ConfigManager();
    }
    return ConfigManager.instance;
  }

  /**
   * 重新加载环境变量与本地配置文件（便于运行时刷新或单元测试隔离）。
   * @returns 重新加载后的配置对象
   */
  public reloadConfig(): McpServerConfig {
    this.config = this.loadConfig();
    return this.config;
  }

  /**
   * 从配置文件与环境变量合并读取 MCP 服务配置（环境变量优先级高于文件）。
   * @returns 合并后的服务配置
   */
  private loadConfig(): McpServerConfig {
    let fileConfig: Partial<McpServerConfig> = {};

    for (const p of CONFIG_PATHS) {
      if (fs.existsSync(p)) {
        try {
          const raw = fs.readFileSync(p, "utf-8");
          fileConfig = JSON.parse(raw);
          break;
        } catch (e: any) {
          console.warn(`[Config] 读取配置文件失败: ${p}`, e?.message);
        }
      }
    }

    const apiKey = (process.env.MCP_API_KEY || fileConfig.apiKey || "").trim();
    const port = Number(process.env.MCP_PORT || fileConfig.port || 3001);
    const host = process.env.MCP_HOST || fileConfig.host || "0.0.0.0";
    const corsOrigins = parseCorsOrigins(process.env.MCP_CORS_ORIGIN);
    const accounts: AccountConfig[] = Array.isArray(fileConfig.accounts)
      ? [...fileConfig.accounts]
      : [];

    // 支持通过环境变量追加单账号: WECHAT_APPID, WECHAT_APPSECRET
    if (process.env.WECHAT_APPID && process.env.WECHAT_APPSECRET) {
      const exists = accounts.find((a) => a.appid === process.env.WECHAT_APPID);
      if (!exists) {
        accounts.push({
          name: process.env.WECHAT_NAME || "Default Account",
          appid: process.env.WECHAT_APPID,
          appsecret: process.env.WECHAT_APPSECRET,
        });
      }
    }

    return {
      apiKey,
      port,
      host,
      corsOrigins,
      accounts,
    };
  }

  /**
   * 获取当前 MCP 服务配置对象。
   * @returns MCP 服务配置快照
   */
  public getConfig(): McpServerConfig {
    return this.config;
  }

  /**
   * 校验生产环境安全配置：支持使用数据库管理的多把 API Key（默认拒绝所有未授权请求），
   * 当未配置静态 MCP_API_KEY 时打印安全提示，不再强制阻塞仅使用数据库 API Key 的生产部署。
   */
  public assertProductionSecurity(): void {
    if (isProductionEnv() && !this.config.apiKey) {
      console.log(
        "[MCP Auth] 未配置静态环境变量 MCP_API_KEY，将仅使用数据库 ApiKey 鉴权（无有效密钥时默认拒绝访问）"
      );
    }
  }

  /**
   * 根据 AppID 查询对应的 AppSecret（依次查静态配置与 PostgreSQL 数据库）。
   * @param appid 目标微信公众号 AppID
   * @returns 对应的 AppSecret 明文
   */
  public async getAccountSecret(appid: string): Promise<string> {
    const acc = this.config.accounts.find((a) => a.appid === appid);
    if (acc && acc.appsecret) {
      return acc.appsecret;
    }

    try {
      const { prisma } = await import("../lib/prisma");
      const dbAcc = await prisma.wechatAccount.findUnique({
        where: { appid },
      });
      if (dbAcc && dbAcc.appsecret) {
        return dbAcc.appsecret;
      }
    } catch {
      // 忽略数据库不可用场景，统一抛出配置缺失说明
    }

    throw new Error(
      `未找到 AppID [${appid}] 对应的公众号配置。请先在 config/wechat.json 或后台配置该账号及其 AppSecret。`
    );
  }

  /**
   * 同步校验调用方传入的静态 API Key（环境变量或配置文件）。
   * 彻底移除空 Key 自动放行逻辑：未配置 apiKey 时一律拒绝（除非在非生产环境显式开启 ALLOW_INSECURE_MCP_NO_AUTH=true）。
   * @param providedKey 调用方请求头传入的密钥（支持 Bearer 前缀）
   * @returns 校验通过返回 true，否则返回 false
   */
  public validateApiKey(providedKey?: string | null): boolean {
    if (!this.config.apiKey) {
      if (!isProductionEnv() && process.env.ALLOW_INSECURE_MCP_NO_AUTH === "true") {
        return true;
      }
      return false;
    }

    if (!providedKey || typeof providedKey !== "string") {
      return false;
    }

    const cleanKey = providedKey.replace(/^Bearer\s+/i, "").trim();
    if (!cleanKey) {
      return false;
    }

    return constantTimeCompare(cleanKey, this.config.apiKey);
  }

  /**
   * 统一异步校验 MCP 请求 API Key：
   * 1) 优先匹配数据库 ApiKey 表（活跃且未过期，自动更新 lastUsedAt）；
   * 2) 其次常量时间比对环境变量 MCP_API_KEY 或静态配置 apiKey；
   * 3) 均未配置有效密钥时默认拒绝（绝不裸奔放行）。
   * @param providedKey 调用方请求头传入的密钥（支持 Bearer 前缀）
   * @returns 校验通过返回 true，否则返回 false
   */
  public async validateApiKeyAsync(providedKey?: string | null): Promise<boolean> {
    if (await verifyUnifiedApiKey(providedKey)) {
      return true;
    }

    // 兼容 config/wechat.json 中的静态 apiKey 或非生产显式免鉴权调试开关
    return this.validateApiKey(providedKey);
  }
}
