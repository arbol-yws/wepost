/**
 * 文件职责：全局公众号上下文 Provider，监听路由 pathname 变化，
 * 在 /login 页面跳过账号接口请求并在离开 /login 后自动刷新账号列表，
 * 同时向外暴露加载状态与明确错误信息以支撑页面错误态与重试交互。
 */
"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";

/**
 * 前端展示用公众号安全数据结构（已脱敏，不含任何密钥或令牌）。
 */
export interface Account {
  /** 公众号内部主键 ID */
  id: string;
  /** 公众号显示名称 */
  name: string;
  /** 微信公众号 AppID */
  appid: string;
  /** 公众号原始 ID（可选） */
  originalId?: string | null;
  /** 公众号类型（service | subscription） */
  accountType: string;
  /** 公众号头像 URL（可选） */
  avatarUrl?: string | null;
  /** 授权模式（direct | component） */
  authType: string;
  /** 授权状态（active | expired | disabled） */
  authStatus: string;
  /** AccessToken 过期时间字符串（可选） */
  tokenExpiresAt?: string | null;
  /** 是否已配置 AppSecret（脱敏标识） */
  hasAppsecret?: boolean;
  /** 是否已缓存 AccessToken（脱敏标识） */
  hasAccessToken?: boolean;
  /** 关联文章统计 */
  _count?: {
    /** 关联文章总数 */
    articles: number;
  };
}

/**
 * 公众号上下文向外暴露的状态与操作接口。
 */
interface AccountContextType {
  /** 当前已绑定的全部公众号列表 */
  accounts: Account[];
  /** 当前选中的工作公众号 */
  currentAccount: Account | null;
  /** 账号列表加载中标志 */
  loading: boolean;
  /** 最近一次加载公众号列表的错误信息（无错误时为 null） */
  error: string | null;
  /** 切换当前工作公众号并持久化到本地存储 */
  setCurrentAccount: (account: Account | null) => void;
  /** 主动重新从服务端拉取公众号列表 */
  refreshAccounts: () => Promise<void>;
}

const AccountContext = createContext<AccountContextType>({
  accounts: [],
  currentAccount: null,
  loading: true,
  error: null,
  setCurrentAccount: () => {},
  refreshAccounts: async () => {},
});

/**
 * 公众号上下文 Provider 组件，负责管理多账号切换、错误状态透出与登录后自动刷新。
 * @param props 包含子节点的属性对象
 * @returns Context Provider JSX
 */
export function AccountProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [currentAccount, setCurrentAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const prevPathnameRef = useRef<string | null>(null);
  const hasLoadedOnceRef = useRef(false);

  /**
   * 从 /api/accounts 拉取脱敏后的公众号列表并恢复上次选中状态。
   */
  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/accounts");
      if (!res.ok) {
        if (res.status === 401) {
          setAccounts([]);
          setCurrentAccount(null);
          return;
        }
        let message = `加载公众号列表失败 (HTTP ${res.status})`;
        try {
          const errJson = await res.json();
          if (errJson?.message) message = errJson.message;
        } catch {
          // 忽略非 JSON 错误体
        }
        setError(message);
        return;
      }

      const json = await res.json();
      if (!json.success || !Array.isArray(json.data)) {
        setError(json.message || "获取公众号列表响应格式异常");
        return;
      }

      setAccounts(json.data);

      const savedId = localStorage.getItem("wepost_active_account_id");
      if (savedId) {
        const match = json.data.find((a: Account) => a.id === savedId);
        if (match) {
          setCurrentAccount(match);
          return;
        }
      }

      if (json.data.length > 0) {
        setCurrentAccount(json.data[0]);
        localStorage.setItem("wepost_active_account_id", json.data[0].id);
      } else {
        setCurrentAccount(null);
      }
    } catch (e: any) {
      const message = `网络异常，无法加载公众号列表：${e?.message || "请检查网络连接"}`;
      console.error("加载公众号失败:", e);
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  // 监听路由变化：/login 页面跳过请求，首次进入业务页或离开 /login 跳转业务页时自动拉取账号
  useEffect(() => {
    const prevPath = prevPathnameRef.current;
    prevPathnameRef.current = pathname;

    if (pathname === "/login") {
      setLoading(false);
      setError(null);
      return;
    }

    if (!hasLoadedOnceRef.current || prevPath === "/login") {
      hasLoadedOnceRef.current = true;
      void fetchAccounts();
    }
  }, [pathname, fetchAccounts]);

  /**
   * 切换当前活跃公众号并将 ID 写入 localStorage。
   * @param account 目标公众号对象或 null
   */
  const handleSetCurrentAccount = (account: Account | null) => {
    setCurrentAccount(account);
    if (account) {
      localStorage.setItem("wepost_active_account_id", account.id);
    } else {
      localStorage.removeItem("wepost_active_account_id");
    }
  };

  return (
    <AccountContext.Provider
      value={{
        accounts,
        currentAccount,
        loading,
        error,
        setCurrentAccount: handleSetCurrentAccount,
        refreshAccounts: fetchAccounts,
      }}
    >
      {children}
    </AccountContext.Provider>
  );
}

/**
 * 读取当前公众号上下文状态与方法的 Hook。
 * @returns AccountContextType 实例
 */
export function useAccount() {
  return useContext(AccountContext);
}
