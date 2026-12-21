/**
 * 文件职责：管理后台登录页面，集成安全回跳路径校验（防开放重定向）与登录态提交交互。
 */
"use client";

import React, { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Layers, Lock, Eye, EyeOff, ArrowRight } from "lucide-react";
import { sanitizeRedirectPath } from "@/lib/redirect";

/**
 * 内部登录表单组件（包裹在 Suspense 内以读取 URL 查询参数）。
 * @returns 登录表单 JSX
 */
function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // 严格校验回跳地址，仅允许站内单斜杠相对路径，防范开放重定向
  const from = sanitizeRedirectPath(searchParams.get("from"));

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  /**
   * 提交管理密码登录，成功后跳转至已校验的站内目标路径。
   * @param e 表单提交事件
   */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setErrorMsg("请输入管理密码");
      return;
    }

    setLoading(true);
    setErrorMsg("");

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || "登录失败，密码不正确");
      } else {
        router.push(from);
        router.refresh();
      }
    } catch (err: any) {
      setErrorMsg(`网络或接口错误: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-8">
      <div className="mb-6">
        <h2 className="text-base font-semibold text-gray-900">系统鉴权认证</h2>
        <p className="text-xs text-gray-400 mt-0.5">请输入管理密码以进入控制台</p>
      </div>

      {errorMsg && (
        <div className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-600 font-medium">
          {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1.5">
            管理员密码
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
              <Lock className="w-4 h-4" />
            </div>
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入后台管理密码"
              autoFocus
              className="w-full pl-10 pr-10 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-gray-600 transition-colors"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 px-4 bg-emerald-600 text-white rounded-xl text-sm font-medium hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50 flex items-center justify-center gap-2"
        >
          {loading ? "正在验证..." : "登录进入控制台"}
          {!loading && <ArrowRight className="w-4 h-4" />}
        </button>
      </form>
    </div>
  );
}

/**
 * 登录页入口组件。
 * @returns 登录页面 JSX
 */
export default function LoginPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4 select-none">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="w-14 h-14 rounded-2xl bg-emerald-600 flex items-center justify-center text-white mx-auto shadow-md mb-4">
            <Layers className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">WePost 管理后台</h1>
          <p className="text-xs text-gray-500 mt-1">微信公众号自动发布与草稿箱管理系统</p>
        </div>

        <Suspense
          fallback={<div className="p-8 text-center text-gray-400 text-xs">加载登录表单...</div>}
        >
          <LoginForm />
        </Suspense>

        <p className="text-center text-[11px] text-gray-400 mt-6">
          管理员密码通过服务器环境变量 <code>ADMIN_PASSWORD</code> 进行配置
        </p>
      </div>
    </div>
  );
}
