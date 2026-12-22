/**
 * 文件职责：草稿箱管理首页（/），支持按类型筛选、300ms 防抖与 AbortController 搜索、
 * 明确错误态与「重新加载」按钮、复用共享分页组件以及全局 Toast 同步反馈。
 */
"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useAccount } from "@/context/AccountContext";
import { useFeedback } from "@/components/FeedbackProvider";
import { ArticleCard, ArticleItem } from "@/components/ArticleCard";
import { Pagination } from "@/components/Pagination";
import {
  FileText,
  RefreshCw,
  Plus,
  Search,
  AlertCircle,
  PenSquare,
  Layers,
  Image as ImageIcon,
} from "lucide-react";

export default function DraftsPage() {
  const {
    currentAccount,
    loading: accountLoading,
    error: accountError,
    refreshAccounts,
  } = useAccount();
  const { toast } = useFeedback();

  const [articles, setArticles] = useState<ArticleItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filterType, setFilterType] = useState<"all" | "news" | "newspic">("all");
  const [page, setPage] = useState(1);
  const pageSize = 6;
  const [pagination, setPagination] = useState({
    total: 0,
    totalPages: 1,
    hasMore: false,
  });
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [currentAccount?.id]);

  const fetchDrafts = useCallback(async () => {
    if (!currentAccount) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setFetchError(null);
    try {
      const url = new URL("/api/articles", window.location.origin);
      url.searchParams.set("accountId", currentAccount.id);
      url.searchParams.set("stage", "draft");
      if (filterType !== "all") {
        url.searchParams.set("type", filterType);
      }
      if (debouncedSearch) {
        url.searchParams.set("search", debouncedSearch);
      }
      url.searchParams.set("page", String(page));
      url.searchParams.set("pageSize", String(pageSize));

      const res = await fetch(url.toString(), { signal: controller.signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setFetchError(data.message || `加载草稿列表失败 (HTTP ${res.status})`);
        return;
      }

      setArticles(data.data || []);
      if (data.pagination) {
        setPagination({
          total: data.pagination.total,
          totalPages: Math.max(1, data.pagination.totalPages),
          hasMore: data.pagination.hasMore,
        });
      }
    } catch (e: any) {
      if (e?.name !== "AbortError") {
        console.error("加载草稿失败", e);
        setFetchError(`网络异常，无法加载草稿列表：${e?.message || "请稍后重试"}`);
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, [currentAccount, debouncedSearch, filterType, page]);

  useEffect(() => {
    if (currentAccount) {
      void fetchDrafts();
    } else {
      setArticles([]);
      setFetchError(null);
      setPagination({ total: 0, totalPages: 1, hasMore: false });
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [currentAccount, fetchDrafts]);

  const handleFilterChange = (type: "all" | "news" | "newspic") => {
    setFilterType(type);
    setPage(1);
  };

  const handleSyncFromWechat = async () => {
    if (!currentAccount) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/accounts/${currentAccount.id}/sync?scope=draft`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(`同步失败: ${data.message || `HTTP ${res.status}`}`);
      } else if (data.partial) {
        toast.warning(data.message || "部分同步完成，请查看失败阶段提示");
        await fetchDrafts();
      } else {
        toast.success(data.message || "同步完成！");
        await fetchDrafts();
      }
    } catch (e: any) {
      toast.error(`网络或接口错误: ${e?.message || "请求失败"}`);
    } finally {
      setSyncing(false);
    }
  };

  if (accountLoading) {
    return (
      <div className="py-16 text-center text-sm text-zinc-400">
        正在初始化工作区环境...
      </div>
    );
  }

  if (accountError) {
    return (
      <div className="editorial-card rounded-2xl border-rose-200/80 p-10 text-center max-w-lg mx-auto mt-10">
        <div className="w-12 h-12 bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/15 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h2 className="text-base font-semibold text-zinc-900 mb-1.5">加载账号列表失败</h2>
        <p className="text-xs text-rose-700 mb-6">{accountError}</p>
        <button
          type="button"
          onClick={() => void refreshAccounts()}
          className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800 transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" /> 重新加载
        </button>
      </div>
    );
  }

  if (!currentAccount) {
    return (
      <div className="editorial-card rounded-2xl p-12 text-center max-w-lg mx-auto mt-12">
        <div className="w-12 h-12 bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <FileText className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-zinc-900 tracking-tight mb-2">
          尚未配置微信公众号
        </h2>
        <p className="text-xs text-zinc-500 mb-6 leading-relaxed">
          请先绑定至少一个微信公众号（填写 AppID 与 AppSecret），即可开始同步草稿、在线排版与自动推送。
        </p>
        <Link
          href="/accounts"
          className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-emerald-700 text-white rounded-xl text-sm font-medium hover:bg-emerald-800 transition-colors shadow-sm"
        >
          <Plus className="w-4 h-4" /> 立即绑定公众号
        </Link>
      </div>
    );
  }

  return (
    <div>
      {/* 顶部标题与操作条 */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 pb-6 border-b border-zinc-200/80 mb-6">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">草稿箱</h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/20">
              {currentAccount.name}
            </span>
            {pagination.total > 0 && (
              <span className="text-xs text-zinc-400 tabular-nums">
                共 {pagination.total} 篇
              </span>
            )}
          </div>
          <p className="text-[13px] text-zinc-500 mt-1.5">
            管理本地与微信后台草稿，支持在线排版预览、图片自动转链并推送至公众平台草稿箱。
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleSyncFromWechat}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-zinc-200/90 bg-white rounded-xl text-sm font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 transition-colors disabled:opacity-50 shadow-sm"
          >
            <RefreshCw
              className={`w-4 h-4 text-emerald-700 ${syncing ? "animate-spin" : ""}`}
            />
            {syncing ? "正在同步..." : "同步微信草稿"}
          </button>

          <Link
            href="/compose"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 rounded-xl text-sm font-medium text-white hover:bg-emerald-800 transition-colors shadow-sm"
          >
            <Plus className="w-4 h-4" /> 撰写新图文
          </Link>
        </div>
      </div>

      {/* 筛选与搜索栏 */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 mb-6">
        <div className="inline-flex p-1 bg-zinc-200/60 rounded-xl gap-0.5 text-xs font-medium text-zinc-600 self-start">
          <button
            type="button"
            onClick={() => handleFilterChange("all")}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
              filterType === "all"
                ? "bg-white text-zinc-900 font-semibold shadow-sm"
                : "hover:text-zinc-900"
            }`}
          >
            <Layers className="w-3.5 h-3.5" /> 全部
          </button>
          <button
            type="button"
            onClick={() => handleFilterChange("news")}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
              filterType === "news"
                ? "bg-white text-zinc-900 font-semibold shadow-sm"
                : "hover:text-zinc-900"
            }`}
          >
            <FileText className="w-3.5 h-3.5 text-zinc-500" /> 图文文章
          </button>
          <button
            type="button"
            onClick={() => handleFilterChange("newspic")}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
              filterType === "newspic"
                ? "bg-white text-emerald-800 font-semibold shadow-sm"
                : "hover:text-zinc-900"
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5 text-emerald-700" /> 贴图笔记
          </button>
        </div>

        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜索草稿标题、摘要或作者..."
            className="w-full pl-10 pr-4 py-2 rounded-xl text-sm editorial-input"
          />
        </div>
      </div>

      {/* 列表渲染 / 加载态 / 错误态 */}
      {loading ? (
        <div className="editorial-card rounded-2xl p-16 text-center text-zinc-400 text-sm">
          正在加载文章草稿...
        </div>
      ) : fetchError ? (
        <div className="editorial-card rounded-2xl border-rose-200/80 p-12 text-center">
          <AlertCircle className="w-9 h-9 text-rose-600 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-zinc-900 mb-1">加载草稿列表失败</h3>
          <p className="text-xs text-rose-700 mb-5 max-w-md mx-auto">{fetchError}</p>
          <button
            type="button"
            onClick={() => void fetchDrafts()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重新加载
          </button>
        </div>
      ) : articles.length === 0 ? (
        <div className="editorial-card rounded-2xl border-dashed border-zinc-300/90 p-14 text-center">
          <div className="w-12 h-12 rounded-2xl bg-zinc-100 text-zinc-500 flex items-center justify-center mx-auto mb-3.5">
            <FileText className="w-5 h-5" />
          </div>
          <h3 className="text-base font-semibold text-zinc-900 mb-1.5">暂无草稿内容</h3>
          <p className="text-xs text-zinc-500 mb-6 max-w-sm mx-auto leading-relaxed">
            {filterType === "all"
              ? "点击「同步微信草稿」拉取已有草稿，或直接「撰写新图文」创作并推送至草稿箱。"
              : `当前筛选类型（${filterType === "news" ? "图文文章" : "贴图笔记"}）下暂无草稿。`}
          </p>
          <div className="flex justify-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={handleSyncFromWechat}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-4 py-2 border border-zinc-200 bg-white rounded-xl text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 text-emerald-700" /> 同步微信草稿
            </button>
            <Link
              href="/compose"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800 transition-colors"
            >
              <PenSquare className="w-3.5 h-3.5" /> 撰写新图文
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {articles.map((item) => (
              <ArticleCard key={item.id} article={item} onRefresh={fetchDrafts} />
            ))}
          </div>

          <Pagination
            page={page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            pageSize={pageSize}
            loading={loading}
            unitLabel="篇草稿"
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}
