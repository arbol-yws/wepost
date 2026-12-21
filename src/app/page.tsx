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
  Sparkles,
  Layers,
  Image as ImageIcon,
} from "lucide-react";

/**
 * 草稿箱首页视图组件。
 * @returns 草稿箱页面 JSX
 */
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

  // 搜索输入 300ms 防抖并重置页码到第 1 页
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // 切换公众号时重置页码到第 1 页
  useEffect(() => {
    setPage(1);
  }, [currentAccount?.id]);

  /**
   * 按当前账号、筛选条件、防抖关键词与页码加载草稿列表（带 AbortController 与错误态捕获）。
   */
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

  /**
   * 切换类型筛选标签并重置回第 1 页。
   * @param type 目标类型（all | news | newspic）
   */
  const handleFilterChange = (type: "all" | "news" | "newspic") => {
    setFilterType(type);
    setPage(1);
  };

  /**
   * 触发从微信同步草稿箱与已发布列表，通过全局 Toast 展示完整成功、部分失败或错误详情。
   */
  const handleSyncFromWechat = async () => {
    if (!currentAccount) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/accounts/${currentAccount.id}/sync`, {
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
    return <div className="p-8 text-gray-500">正在初始化账号环境...</div>;
  }

  if (accountError) {
    return (
      <div className="bg-white rounded-2xl border border-red-200 p-10 text-center max-w-xl mx-auto mt-10 shadow-sm">
        <div className="w-14 h-14 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4">
          <AlertCircle className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-bold text-gray-900 mb-2">加载账号列表失败</h2>
        <p className="text-xs text-red-600 mb-6">{accountError}</p>
        <button
          type="button"
          onClick={() => void refreshAccounts()}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 text-white rounded-xl text-sm font-medium hover:bg-emerald-700"
        >
          <RefreshCw className="w-4 h-4" /> 重新加载
        </button>
      </div>
    );
  }

  if (!currentAccount) {
    return (
      <div className="bg-white rounded-2xl border border-gray-200 p-12 text-center max-w-xl mx-auto mt-12 shadow-sm">
        <div className="w-16 h-16 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4">
          <AlertCircle className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold text-gray-900 mb-2">尚未配置公众号授权</h2>
        <p className="text-sm text-gray-500 mb-6 leading-relaxed">
          在开始浏览草稿或自动发布文章前，请先接入您的微信公众号（提供 AppID 与 AppSecret）。
        </p>
        <Link
          href="/accounts"
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 text-white rounded-xl text-sm font-medium hover:bg-emerald-700 transition-colors shadow-sm"
        >
          <Plus className="w-4 h-4" /> 立即添加公众号
        </Link>
      </div>
    );
  }

  return (
    <div>
      {/* 顶部操作条 */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-8">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-gray-900">草稿箱</h1>
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
              {currentAccount.name}
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            浏览本地与微信后台草稿，支持在线编辑、一键图片转链并同步到微信公众平台草稿箱
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={handleSyncFromWechat}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-4 py-2 border border-gray-200 bg-white rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50 hover:text-gray-900 transition-colors disabled:opacity-50 shadow-sm"
          >
            <RefreshCw className={`w-4 h-4 text-emerald-600 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "正在拉取微信草稿..." : "从微信同步草稿"}
          </button>

          <Link
            href="/compose"
            className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 rounded-xl text-sm font-medium text-white hover:bg-emerald-700 transition-colors shadow-sm"
          >
            <Plus className="w-4 h-4" /> 撰写并推送文章
          </Link>
        </div>
      </div>

      {/* 搜索与类型快捷筛选 */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 mb-6">
        <div className="inline-flex p-1 bg-gray-100 rounded-xl gap-1 text-xs font-medium text-gray-600 self-start">
          <button
            type="button"
            onClick={() => handleFilterChange("all")}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
              filterType === "all"
                ? "bg-white text-gray-900 font-semibold shadow-sm"
                : "hover:text-gray-900"
            }`}
          >
            <Layers className="w-3.5 h-3.5" /> 全部
          </button>
          <button
            type="button"
            onClick={() => handleFilterChange("news")}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
              filterType === "news"
                ? "bg-white text-indigo-700 font-semibold shadow-sm"
                : "hover:text-gray-900"
            }`}
          >
            <FileText className="w-3.5 h-3.5 text-indigo-600" /> 文章
          </button>
          <button
            type="button"
            onClick={() => handleFilterChange("newspic")}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
              filterType === "newspic"
                ? "bg-white text-emerald-700 font-semibold shadow-sm"
                : "hover:text-gray-900"
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5 text-emerald-600" /> 贴图
          </button>
        </div>

        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜索草稿标题、摘要或作者..."
            className="w-full pl-10 pr-4 py-2 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all shadow-sm"
          />
        </div>
      </div>

      {/* 列表渲染 / 加载态 / 错误态 */}
      {loading ? (
        <div className="p-16 text-center text-gray-400 text-sm">正在加载文章草稿...</div>
      ) : fetchError ? (
        <div className="bg-white rounded-2xl border border-red-200 p-12 text-center">
          <AlertCircle className="w-10 h-10 text-red-500 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-gray-800 mb-1">加载草稿列表失败</h3>
          <p className="text-xs text-red-600 mb-5 max-w-md mx-auto">{fetchError}</p>
          <button
            type="button"
            onClick={() => void fetchDrafts()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-medium hover:bg-emerald-700"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重新加载
          </button>
        </div>
      ) : articles.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-16 text-center">
          <FileText className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-gray-700 mb-1">暂无草稿内容</h3>
          <p className="text-xs text-gray-400 mb-5 max-w-sm mx-auto">
            {filterType === "all"
              ? "你可以点击“从微信同步草稿”拉取已有的线上草稿，或点击“撰写并推送文章”创作新图文并推入草稿箱。"
              : `当前没有筛选为【${filterType === "news" ? "文章" : "贴图"}】类型的草稿。`}
          </p>
          <div className="flex justify-center gap-3">
            <button
              type="button"
              onClick={handleSyncFromWechat}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-4 py-2 border border-gray-200 rounded-lg text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              <RefreshCw className="w-3.5 h-3.5 text-emerald-600" /> 同步微信草稿
            </button>
            <Link
              href="/compose"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700"
            >
              <Sparkles className="w-3.5 h-3.5" /> 创作新图文
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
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
