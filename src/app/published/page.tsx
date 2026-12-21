/**
 * 文件职责：已发布文章列表页面（/published），
 * 复用共享分页组件支持翻页与切账号/搜索重置第 1 页，并集成 300ms 搜索防抖与 AbortController。
 */
"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useAccount } from "@/context/AccountContext";
import { ArticleCard, ArticleItem } from "@/components/ArticleCard";
import { Pagination } from "@/components/Pagination";
import { Send, RefreshCw, Search, AlertCircle } from "lucide-react";

/**
 * 已发布文章页面组件。
 * @returns 已发布文章列表 JSX
 */
export default function PublishedPage() {
  const { currentAccount, loading: accountLoading } = useAccount();
  const [articles, setArticles] = useState<ArticleItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 6;
  const [pagination, setPagination] = useState({
    total: 0,
    totalPages: 1,
    hasMore: false,
  });
  const abortRef = useRef<AbortController | null>(null);

  // 搜索输入 300ms 防抖并重置回第 1 页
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
   * 按当前账号、防抖搜索词与页码拉取已发布文章列表（带 AbortController 防乱序响应）。
   */
  const fetchPublished = useCallback(async () => {
    if (!currentAccount) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    try {
      const url = new URL("/api/articles", window.location.origin);
      url.searchParams.set("accountId", currentAccount.id);
      url.searchParams.set("stage", "published");
      if (debouncedSearch) {
        url.searchParams.set("search", debouncedSearch);
      }
      url.searchParams.set("page", String(page));
      url.searchParams.set("pageSize", String(pageSize));

      const res = await fetch(url.toString(), { signal: controller.signal });
      const data = await res.json();
      if (data.success) {
        setArticles(data.data);
        if (data.pagination) {
          setPagination({
            total: data.pagination.total,
            totalPages: Math.max(1, data.pagination.totalPages),
            hasMore: data.pagination.hasMore,
          });
        }
      }
    } catch (e: any) {
      if (e?.name !== "AbortError") {
        console.error("加载已发布图文失败", e);
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, [currentAccount, debouncedSearch, page]);

  useEffect(() => {
    if (currentAccount) {
      void fetchPublished();
    } else {
      setArticles([]);
      setPagination({ total: 0, totalPages: 1, hasMore: false });
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [currentAccount, fetchPublished]);

  /**
   * 触发从微信同步已发布文章与草稿列表，展示真实同步结果或错误详情。
   */
  const handleSyncFromWechat = async () => {
    if (!currentAccount) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/accounts/${currentAccount.id}/sync`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(`同步失败: ${data.message || "微信接口返回错误"}`);
      } else {
        alert(data.message || "同步完成！");
        await fetchPublished();
      }
    } catch (e: any) {
      alert(`网络或接口错误: ${e.message}`);
    } finally {
      setSyncing(false);
    }
  };

  if (accountLoading) {
    return <div className="p-8 text-gray-500">正在初始化账号环境...</div>;
  }

  if (!currentAccount) {
    return (
      <div className="bg-white rounded-2xl border border-gray-200 p-12 text-center max-w-xl mx-auto mt-12 shadow-sm">
        <div className="w-16 h-16 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4">
          <AlertCircle className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold text-gray-900 mb-2">尚未配置公众号授权</h2>
        <p className="text-sm text-gray-500 mb-6">请先前往账号管理配置微信公众号。</p>
        <Link
          href="/accounts"
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 text-white rounded-xl text-sm font-medium hover:bg-emerald-700"
        >
          前往配置公众号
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
            <h1 className="text-2xl font-bold text-gray-900">已发布文章列表</h1>
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
              {currentAccount.name}
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            实时查看通过微信 freepublish 接口发布的图文，支持直达微信文章阅读原件
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleSyncFromWechat}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-4 py-2 border border-gray-200 bg-white rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50 shadow-sm"
          >
            <RefreshCw className={`w-4 h-4 text-emerald-600 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "正在拉取已发布文章..." : "从微信同步已发布内容"}
          </button>
        </div>
      </div>

      {/* 搜索框 */}
      <div className="flex items-center gap-4 mb-6">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜索已发布文章标题或作者..."
            className="w-full pl-10 pr-4 py-2 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all shadow-sm"
          />
        </div>
      </div>

      {/* 列表渲染 */}
      {loading ? (
        <div className="p-16 text-center text-gray-400 text-sm">正在加载已发布文章...</div>
      ) : articles.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-16 text-center">
          <Send className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-gray-700 mb-1">暂无已发布文章记录</h3>
          <p className="text-xs text-gray-400 mb-5 max-w-sm mx-auto">
            点击“从微信同步已发布内容”拉取微信公众号已成功群发/发布的图文。
          </p>
          <button
            onClick={handleSyncFromWechat}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-gray-200 rounded-lg text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            <RefreshCw className="w-3.5 h-3.5 text-emerald-600" /> 立即同步已发布列表
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {articles.map((item) => (
              <ArticleCard key={item.id} article={item} onRefresh={fetchPublished} />
            ))}
          </div>

          <Pagination
            page={page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            pageSize={pageSize}
            loading={loading}
            unitLabel="篇已发布文章"
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}
