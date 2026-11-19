"use client";

import React, { createContext, useContext, useEffect, useState } from "react";

export interface Account {
  id: string;
  name: string;
  appid: string;
  originalId?: string;
  accountType: string;
  avatarUrl?: string;
  authType: string;
  authStatus: string;
  tokenExpiresAt?: string;
  _count?: {
    articles: number;
  };
}

interface AccountContextType {
  accounts: Account[];
  currentAccount: Account | null;
  loading: boolean;
  setCurrentAccount: (account: Account | null) => void;
  refreshAccounts: () => Promise<void>;
}

const AccountContext = createContext<AccountContextType>({
  accounts: [],
  currentAccount: null,
  loading: true,
  setCurrentAccount: () => {},
  refreshAccounts: async () => {},
});

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [currentAccount, setCurrentAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchAccounts = async () => {
    try {
      const res = await fetch("/api/accounts");
      const json = await res.json();
      if (json.success && json.data) {
        setAccounts(json.data);

        // 如果之前有选中的公众号，恢复它；否则默认选择第一个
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
      }
    } catch (e) {
      console.error("加载公众号失败:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAccounts();
  }, []);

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
        setCurrentAccount: handleSetCurrentAccount,
        refreshAccounts: fetchAccounts,
      }}
    >
      {children}
    </AccountContext.Provider>
  );
}

export function useAccount() {
  return useContext(AccountContext);
}
