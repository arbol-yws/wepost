/**
 * 文件职责：管理后台响应式应用外壳，桌面端展示固定左侧边栏（md:ml-64），
 * 移动端提供顶部导航栏与抽屉式侧边菜单，登录页保持独立全屏居中布局。
 */
"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Layers, Menu } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { useAccount } from "@/context/AccountContext";

/**
 * 应用全局页面容器组件。
 * @param props 页面内容子节点
 * @returns 响应式页面布局 JSX
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { currentAccount } = useAccount();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isLoginPage = pathname === "/login";

  // 路由切换时自动收起移动端抽屉菜单
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  if (isLoginPage) {
    return <main className="min-h-screen bg-slate-50">{children}</main>;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row">
      {/* 移动端顶部导航栏 */}
      <header className="md:hidden sticky top-0 z-20 h-14 bg-white border-b border-gray-200 px-4 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="p-2 -ml-2 rounded-lg text-gray-600 hover:bg-gray-100 transition-colors"
            aria-label="打开导航菜单"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="w-7 h-7 rounded-lg bg-emerald-600 flex items-center justify-center text-white flex-shrink-0">
            <Layers className="w-4 h-4" />
          </div>
          <span className="font-bold text-gray-900 text-sm">WePost</span>
        </div>

        {currentAccount && (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 truncate max-w-[140px]">
            {currentAccount.name}
          </span>
        )}
      </header>

      <Sidebar
        mobileOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
      />

      <main className="md:ml-64 flex-1 p-4 sm:p-6 md:p-8 min-h-screen max-w-7xl w-full">
        {children}
      </main>
    </div>
  );
}
