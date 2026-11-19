import fs from "fs";
import path from "path";
import dotenv from "dotenv";

dotenv.config();

export interface AccountConfig {
  name?: string;
  appid: string;
  appsecret: string;
}

export interface McpServerConfig {
  apiKey: string;
  port: number;
  host: string;
  accounts: AccountConfig[];
}

const CONFIG_PATHS = [
  path.resolve(process.cwd(), "config/wechat.json"),
  path.resolve(process.cwd(), "config.json"),
];

export class ConfigManager {
  private static instance: ConfigManager;
  private config: McpServerConfig;

  private constructor() {
    this.config = this.loadConfig();
  }

  public static getInstance(): ConfigManager {
    if (!ConfigManager.instance) {
      ConfigManager.instance = new ConfigManager();
    }
    return ConfigManager.instance;
  }

  private loadConfig(): McpServerConfig {
    let fileConfig: Partial<McpServerConfig> = {};

    for (const p of CONFIG_PATHS) {
      if (fs.existsSync(p)) {
        try {
          const raw = fs.readFileSync(p, "utf-8");
          fileConfig = JSON.parse(raw);
          break;
        } catch (e: any) {
          console.warn(`[Config] 读取配置文件失败: ${p}`, e.message);
        }
      }
    }

    // 环境变量优先级高于文件
    const apiKey =
      process.env.MCP_API_KEY ||
      fileConfig.apiKey ||
      "";
    const port = Number(process.env.MCP_PORT || fileConfig.port || 3001);
    const host = process.env.MCP_HOST || fileConfig.host || "0.0.0.0";
    const accounts: AccountConfig[] = fileConfig.accounts || [];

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
      accounts,
    };
  }

  public getConfig(): McpServerConfig {
    return this.config;
  }

  /**
   * 根据 AppID 获取对应的 AppSecret
   */
  public async getAccountSecret(appid: string): Promise<string> {
    const acc = this.config.accounts.find((a) => a.appid === appid);
    if (acc && acc.appsecret) {
      return acc.appsecret;
    }

    // 尝试从 Prisma SQLite 数据库查找
    try {
      const { prisma } = await import("../lib/prisma");
      const dbAcc = await prisma.wechatAccount.findUnique({
        where: { appid },
      });
      if (dbAcc && dbAcc.appsecret) {
        return dbAcc.appsecret;
      }
    } catch {
      // 忽略数据库未连接情况
    }

    throw new Error(
      `未找到 AppID [${appid}] 对应的公众号配置。请先在 config/wechat.json 或后台配置该账号及其 AppSecret。`
    );
  }

  /**
   * 验证 API Key
   */
  public validateApiKey(providedKey?: string | null): boolean {
    if (!this.config.apiKey) return true; // 未配置 key 则放行
    if (!providedKey) return false;
    const cleanKey = providedKey.replace(/^Bearer\s+/i, "").trim();
    return cleanKey === this.config.apiKey;
  }
}
