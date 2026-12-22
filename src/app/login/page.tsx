/**
 * 文件职责：管理后台登录页面，采用 Editorial + Modern SaaS 克制视觉，
 * 集成安全回跳路径校验（防开放重定向）与登录态提交交互。
 */
"use client";

import React, { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Feather, Lock, Eye, EyeOff, ArrowRight } from "lucide-react";
import { sanitizeRedirectPath } from "@/lib/redirect";

/**
 * 内部登录表单组件（包裹在 Suspense 内以读取 URL 查询参数）。
 */
function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const from = sanitizeRedirectPath(searchParams.get("from"));

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setErrorMsg("请输入管理员密码");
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

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || "登录失败，密码不正确");
      } else {
        router.push(from);
        router.refresh();
      }
    } catch (err: any) {
      setErrorMsg(`网络或接口错误: ${err?.message || "请求失败"}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="editorial-card rounded-2xl p-7 sm:p-8">
      <div className="mb-6">
        <h2 className="text-base font-semibold text-zinc-900 tracking-tight">
          管理员登录
        </h2>
        <p className="text-xs text-zinc-500 mt-1">
          验证身份后进入微信公众号内容与 MCP 控制台
        </p>
      </div>

      {errorMsg && (
        <div className="mb-5 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium leading-relaxed">
          {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="block text-xs font-medium text-zinc-700 mb-1.5">
            管理员密码
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-zinc-400">
              <Lock className="w-4 h-4" />
            </div>
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入后台管理密码"
              autoFocus
              className="w-full pl-10 pr-10 py-2.5 rounded-xl text-sm editorial-input"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-zinc-400 hover:text-zinc-700 transition-colors"
              aria-label={showPassword ? "隐藏密码" : "显示密码"}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-medium transition-colors shadow-sm disabled:opacity-50 flex items-center justify-center gap-2"
        >
          {loading ? "正在验证..." : "进入控制台"}
          {!loading && <ArrowRight className="w-4 h-4" />}
        </button>
      </form>
    </div>
  );
}

/**
 * 登录页入口组件。
 */
export default function LoginPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f7f7f5] px-4 py-12 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(4,120,87,0.06),_transparent_55%)]"
      />
      <div className="w-full max-w-[400px] relative z-10">
        <div className="text-center mb-7">
          <div className="w-12 h-12 rounded-2xl bg-emerald-700 flex items-center justify-center text-white mx-auto shadow-sm mb-4">
            <Feather className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">
            WePost
          </h1>
          <p className="text-xs text-zinc-500 mt-1.5">
            微信公众号多账号发布平台与 MCP 服务
          </p>
        </div>

        <Suspense
          fallback={
            <div className="editorial-card rounded-2xl p-8 text-center text-zinc-400 text-xs">
              加载登录表单...
            </div>
          }
        >
          <LoginForm />
        </Suspense>

        <p className="text-center text-[11.5px] text-zinc-400 mt-6">
          管理员密码由环境变量{" "}
          <code className="px-1.5 py-0.5 rounded bg-zinc-200/60 text-zinc-600 font-mono text-[11px]">
            ADMIN_PASSWORD
          </code>{" "}
          配置
        </p>
      </div>
    </div>
  );
}
