/**
 * 文件职责：管理后台左侧导航栏组件（兼容桌面端固定栏与移动端抽屉菜单），
 * 提供多公众号切换器、分组导航菜单（含 API Key 管理）、运行状态展示与统一确认退出登录。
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
  Building2,
  KeyRound,
  Feather,
  ChevronDown,
  Check,
  LogOut,
  X,
  Plus,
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
      message: "确定要退出后台登录吗？退出后需重新输入管理员密码。",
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

  const navGroups = [
    {
      label: "内容工作台",
      items: [
        { href: "/", label: "草稿箱", icon: FileText },
        { href: "/published", label: "已发布文章", icon: Send },
        { href: "/compose", label: "撰写与排版", icon: PenSquare },
      ],
    },
    {
      label: "系统与集成",
      items: [
        { href: "/accounts", label: "公众号管理", icon: Building2 },
        { href: "/api-keys", label: "API Key 管理", icon: KeyRound },
      ],
    },
  ];

  return (
    <>
      {/* 移动端半透明遮罩 */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-zinc-950/35 backdrop-blur-[2px] z-30 md:hidden transition-opacity"
          onClick={onClose}
        />
      )}

      <aside
        className={`w-64 bg-white border-r border-zinc-200/80 flex flex-col h-screen fixed left-0 top-0 select-none z-40 transition-transform duration-200 ease-out md:translate-x-0 ${
          mobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
        }`}
      >
        {/* 品牌标识 */}
        <div className="h-16 flex items-center justify-between px-5 border-b border-zinc-100">
          <Link
            href="/"
            onClick={() => onClose?.()}
            className="flex items-center gap-2.5 group"
          >
            <div className="w-8 h-8 rounded-xl bg-emerald-700 group-hover:bg-emerald-800 transition-colors flex items-center justify-center text-white shadow-sm">
              <Feather className="w-4 h-4" />
            </div>
            <div>
              <h1 className="font-semibold text-zinc-900 text-[15px] tracking-tight leading-tight">
                WePost
              </h1>
              <p className="text-[11px] text-zinc-400 leading-tight">
                WeChat Publishing & MCP
              </p>
            </div>
          </Link>

          <button
            type="button"
            onClick={onClose}
            className="md:hidden p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition-colors"
            aria-label="关闭导航菜单"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 公众号切换选择器 */}
        <div className="px-4 py-3.5 border-b border-zinc-100">
          <label className="text-[11px] font-medium text-zinc-400 tracking-wide block mb-1.5 px-0.5">
            工作公众号
          </label>
          <div className="relative">
            <button
              type="button"
              onClick={() => setDropdownOpen(!dropdownOpen)}
              className="w-full bg-[#fafaf8] hover:bg-zinc-100/80 border border-zinc-200/80 rounded-xl px-3 py-2 text-left flex items-center justify-between transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0 pr-2">
                <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/15 flex items-center justify-center text-xs font-semibold flex-shrink-0">
                  {currentAccount ? currentAccount.name.slice(0, 1) : "?"}
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-zinc-900 truncate leading-snug">
                    {currentAccount ? currentAccount.name : "未选择公众号"}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate flex items-center gap-1.5">
                    {currentAccount ? (
                      <>
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-600" />
                        <span>
                          {currentAccount.accountType === "service" ? "服务号" : "订阅号"}
                        </span>
                      </>
                    ) : (
                      <span>点击选择或添加</span>
                    )}
                  </div>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-zinc-400 flex-shrink-0 transition-transform duration-150 ${
                  dropdownOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {dropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setDropdownOpen(false)}
                />
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-zinc-200/90 rounded-xl shadow-lg shadow-zinc-900/5 z-40 max-h-64 overflow-y-auto py-1.5">
                  {accounts.length === 0 ? (
                    <div className="px-3 py-4 text-xs text-zinc-500 text-center">
                      暂无已绑定的公众号
                    </div>
                  ) : (
                    accounts.map((acc) => {
                      const active = currentAccount?.id === acc.id;
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => {
                            setCurrentAccount(acc);
                            setDropdownOpen(false);
                            onClose?.();
                          }}
                          className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between transition-colors ${
                            active
                              ? "bg-emerald-50/70 text-emerald-900 font-medium"
                              : "text-zinc-700 hover:bg-zinc-50"
                          }`}
                        >
                          <div className="truncate pr-2">
                            <div className="truncate text-[13px]">{acc.name}</div>
                            <div className="text-[11px] text-zinc-400 font-mono truncate">
                              {acc.appid}
                            </div>
                          </div>
                          {active && (
                            <Check className="w-4 h-4 text-emerald-700 flex-shrink-0" />
                          )}
                        </button>
                      );
                    })
                  )}
                  <div className="border-t border-zinc-100 mt-1.5 pt-1.5 px-1.5">
                    <Link
                      href="/accounts"
                      onClick={() => {
                        setDropdownOpen(false);
                        onClose?.();
                      }}
                      className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-emerald-700 hover:bg-emerald-50 font-medium transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" /> 绑定新公众号
                    </Link>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 分组导航菜单 */}
        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.label}>
              <div className="px-3 mb-1.5 text-[11px] font-medium text-zinc-400 tracking-wide">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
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
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13.5px] font-medium transition-all duration-150 ${
                        isActive
                          ? "bg-emerald-50/90 text-emerald-900 ring-1 ring-inset ring-emerald-600/15"
                          : "text-zinc-600 hover:bg-zinc-100/70 hover:text-zinc-900"
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 flex-shrink-0 ${
                          isActive ? "text-emerald-700" : "text-zinc-400"
                        }`}
                      />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* 底部退出登录与实时状态 */}
        <div className="px-3 pb-2.5">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-zinc-500 hover:text-rose-700 hover:bg-rose-50/80 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>退出登录</span>
          </button>
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-100 text-[11.5px] text-zinc-500 flex items-center justify-between bg-[#fafaf8]/70">
          <span className="tabular-nums">已绑定 {accounts.length} 个账号</span>
          {error ? (
            <span className="flex items-center gap-1.5 text-rose-700 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
              连接异常
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-emerald-700 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
              运行正常
            </span>
          )}
        </div>
      </aside>
    </>
  );
}
