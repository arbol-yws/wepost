/**
 * 文件职责：管理后台左侧导航栏组件（兼容桌面端固定栏与移动端抽屉菜单），
 * 提供多公众号切换器、页面导航菜单、真实运行状态展示与统一确认退出登录操作。
 */
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "@/context/AccountContext";
import { useFeedback } from "@/components/FeedbackProvider";
import {
  FileText,
  Send,
  PenSquare,
  Settings,
  Layers,
  ChevronDown,
  CheckCircle2,
  LogOut,
  X,
} from "lucide-react";

/**
 * 侧边栏组件属性定义。
 */
interface SidebarProps {
  /** 移动端抽屉是否展开 */
  mobileOpen?: boolean;
  /** 关闭移动端抽屉回调 */
  onClose?: () => void;
}

/**
 * 侧边导航栏组件。
 * @param props 移动端展开控制属性
 * @returns 侧边栏及移动端遮罩 JSX
 */
export function Sidebar({ mobileOpen = false, onClose }: SidebarProps) {
  const pathname = usePathname();
  const { accounts, currentAccount, setCurrentAccount, error } = useAccount();
  const { confirm, toast } = useFeedback();
  const [dropdownOpen, setDropdownOpen] = useState(false);

  /**
   * 通过全局确认框确认后安全退出后台登录。
   */
  const handleLogout = async () => {
    const confirmed = await confirm({
      title: "退出登录",
      message: "确定要退出后台登录吗？退出后需重新输入管理密码。",
      confirmText: "退出登录",
      danger: true,
    });
    if (!confirmed) return;

    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) {
        toast.error("退出登录请求异常，将直接跳转至登录页");
      }
    } finally {
      window.location.href = "/login";
    }
  };

  const navItems = [
    { href: "/", label: "草稿箱", icon: FileText },
    { href: "/published", label: "已发布文章", icon: Send },
    { href: "/compose", label: "撰写并推送", icon: PenSquare },
    { href: "/accounts", label: "公众号授权管理", icon: Settings },
  ];

  return (
    <>
      {/* 移动端半透明遮罩 */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-30 md:hidden"
          onClick={onClose}
        />
      )}

      <aside
        className={`w-64 bg-white border-r border-gray-200 flex flex-col h-screen fixed left-0 top-0 select-none z-40 transition-transform duration-200 ease-out md:translate-x-0 ${
          mobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
        }`}
      >
        {/* 品牌标识 */}
        <div className="h-16 flex items-center justify-between px-6 border-b border-gray-100">
          <div className="flex items-center">
            <div className="w-9 h-9 rounded-lg bg-emerald-600 flex items-center justify-center text-white mr-3 shadow-sm">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-gray-900 text-base leading-tight">WePost</h1>
              <p className="text-xs text-gray-400">公众号自动发布系统</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="md:hidden p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
            aria-label="关闭导航菜单"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 公众号切换选择器 */}
        <div className="p-4 border-b border-gray-100">
          <label className="text-[11px] font-semibold text-gray-400 tracking-wider uppercase block mb-1.5">
            当前操作公众号
          </label>
          <div className="relative">
            <button
              type="button"
              onClick={() => setDropdownOpen(!dropdownOpen)}
              className="w-full bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-lg px-3 py-2 text-left flex items-center justify-between transition-colors"
            >
              <div className="truncate pr-2">
                <div className="text-sm font-medium text-gray-800 truncate">
                  {currentAccount ? currentAccount.name : "未选择公众号"}
                </div>
                <div className="text-[11px] text-gray-500 truncate flex items-center gap-1">
                  {currentAccount ? (
                    <>
                      <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                      <span>
                        {currentAccount.accountType === "service" ? "服务号" : "订阅号"}
                      </span>
                    </>
                  ) : (
                    <span>点击切换或添加</span>
                  )}
                </div>
              </div>
              <ChevronDown className="w-4 h-4 text-gray-400 flex-shrink-0" />
            </button>

            {dropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setDropdownOpen(false)}
                />
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-40 max-h-60 overflow-y-auto py-1">
                  {accounts.length === 0 ? (
                    <div className="p-3 text-xs text-gray-500 text-center">
                      暂无公众号，请先去授权添加
                    </div>
                  ) : (
                    accounts.map((acc) => (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => {
                          setCurrentAccount(acc);
                          setDropdownOpen(false);
                          onClose?.();
                        }}
                        className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between hover:bg-gray-50 ${
                          currentAccount?.id === acc.id
                            ? "bg-emerald-50 text-emerald-700 font-medium"
                            : "text-gray-700"
                        }`}
                      >
                        <div className="truncate">
                          <div className="truncate">{acc.name}</div>
                          <div className="text-[11px] text-gray-400 truncate">{acc.appid}</div>
                        </div>
                        {currentAccount?.id === acc.id && (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 ml-2" />
                        )}
                      </button>
                    ))
                  )}
                  <div className="border-t border-gray-100 mt-1 pt-1">
                    <Link
                      href="/accounts"
                      onClick={() => {
                        setDropdownOpen(false);
                        onClose?.();
                      }}
                      className="block px-3 py-1.5 text-xs text-emerald-600 hover:bg-gray-50 text-center font-medium"
                    >
                      + 添加新公众号授权
                    </Link>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 导航菜单 */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const isActive =
              item.href === "/compose"
                ? pathname.startsWith("/compose")
                : pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => onClose?.()}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-emerald-50 text-emerald-700"
                    : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                }`}
              >
                <Icon
                  className={`w-4 h-4 ${isActive ? "text-emerald-600" : "text-gray-400"}`}
                />
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* 退出登录按钮 */}
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-gray-500 hover:text-red-600 hover:bg-red-50 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>退出登录</span>
          </button>
        </div>

        {/* 底部实时服务状态 */}
        <div className="p-4 border-t border-gray-100 text-xs text-gray-400 flex items-center justify-between">
          <span>已绑定 {accounts.length} 个账号</span>
          {error ? (
            <span className="flex items-center gap-1 text-red-600 font-medium">
              <span className="w-2 h-2 rounded-full bg-red-500"></span>
              连接异常
            </span>
          ) : (
            <span className="flex items-center gap-1 text-emerald-600 font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              服务正常
            </span>
          )}
        </div>
      </aside>
    </>
  );
}
