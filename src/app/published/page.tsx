/**
 * 文件职责：已发布文章列表页面（/published），采用 Editorial + Modern SaaS 视觉，
 * 复用共享分页组件、支持增量同步与 48001 权限提示栏、300ms 防抖搜索与全局 Toast 反馈。
 */
"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useAccount } from "@/context/AccountContext";
import { useFeedback } from "@/components/FeedbackProvider";
import { ArticleCard, ArticleItem } from "@/components/ArticleCard";
import { Pagination } from "@/components/Pagination";
import { Send, RefreshCw, Search, AlertCircle, Info } from "lucide-react";

export default function PublishedPage() {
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
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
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

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
    setSyncNotice(null);
  }, [currentAccount?.id]);

  const fetchPublished = useCallback(async () => {
    if (!currentAccount) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setFetchError(null);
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
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setFetchError(data.message || `加载已发布文章失败 (HTTP ${res.status})`);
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
        console.error("加载已发布图文失败", e);
        setFetchError(`网络异常，无法加载已发布文章：${e?.message || "请稍后重试"}`);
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
      setFetchError(null);
      setPagination({ total: 0, totalPages: 1, hasMore: false });
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [currentAccount, fetchPublished]);

  const handleSyncFromWechat = async () => {
    if (!currentAccount) return;
    setSyncing(true);
    setSyncNotice(null);
    try {
      const res = await fetch(`/api/accounts/${currentAccount.id}/sync?scope=published`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      const publishedErr: string | undefined = data.data?.publishedError;
      if (publishedErr) {
        if (publishedErr.includes("48001")) {
          const msg =
            "微信官方限制：个人主体或未认证公众号无权调用发布能力接口 (48001 api unauthorized)，该接口仅面向企业/组织认证公众号开放。";
          setSyncNotice(msg);
          toast.warning(msg);
        } else {
          setSyncNotice(publishedErr);
          toast.error(`同步失败: ${publishedErr}`);
        }
      } else if (!res.ok || !data.success) {
        toast.error(`同步失败: ${data.message || `HTTP ${res.status}`}`);
      } else if (data.partial) {
        toast.warning(data.message || "部分同步完成，请查看失败阶段提示");
        await fetchPublished();
      } else {
        toast.success(data.message || "增量同步完成！");
        await fetchPublished();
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
          className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800"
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
          <Send className="w-5 h-5" />
        </div>
        <h2 className="text-lg font-semibold text-zinc-900 tracking-tight mb-2">
          尚未配置微信公众号
        </h2>
        <p className="text-xs text-zinc-500 mb-6">请先前往公众号管理绑定微信公众号。</p>
        <Link
          href="/accounts"
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-700 text-white rounded-xl text-sm font-medium hover:bg-emerald-800 transition-colors"
        >
          前往绑定公众号
        </Link>
      </div>
    );
  }

  return (
    <div>
      {/* 顶部操作条 */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 pb-6 border-b border-zinc-200/80 mb-6">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">
              已发布文章
            </h1>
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
            通过微信 freepublish 增量同步已发表图文，获取永久公开阅读链接（article_url）。
          </p>
        </div>

        <button
          type="button"
          onClick={handleSyncFromWechat}
          disabled={syncing}
          className="inline-flex items-center gap-1.5 px-4 py-2 border border-zinc-200/90 bg-white rounded-xl text-sm font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 transition-colors disabled:opacity-50 shadow-sm self-start md:self-auto"
        >
          <RefreshCw
            className={`w-4 h-4 text-emerald-700 ${syncing ? "animate-spin" : ""}`}
          />
          {syncing ? "正在增量同步..." : "增量同步已发布列表"}
        </button>
      </div>

      {/* 权限提示栏 */}
      {syncNotice && (
        <div className="mb-6 px-4 py-3.5 rounded-2xl bg-amber-50 border border-amber-200/90 flex items-start gap-3 text-amber-900 text-xs leading-relaxed">
          <Info className="w-4 h-4 mt-0.5 text-amber-700 flex-shrink-0" />
          <div>
            <span className="font-semibold">接口权限说明：</span>
            {syncNotice}
          </div>
        </div>
      )}

      {/* 搜索框 */}
      <div className="flex items-center gap-4 mb-6">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜索已发布文章标题或作者..."
            className="w-full pl-10 pr-4 py-2 rounded-xl text-sm editorial-input"
          />
        </div>
      </div>

      {/* 列表渲染 / 加载态 / 错误态 */}
      {loading ? (
        <div className="editorial-card rounded-2xl p-16 text-center text-zinc-400 text-sm">
          正在加载已发布文章...
        </div>
      ) : fetchError ? (
        <div className="editorial-card rounded-2xl border-rose-200/80 p-12 text-center">
          <AlertCircle className="w-9 h-9 text-rose-600 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-zinc-900 mb-1">加载已发布文章失败</h3>
          <p className="text-xs text-rose-700 mb-5 max-w-md mx-auto">{fetchError}</p>
          <button
            type="button"
            onClick={() => void fetchPublished()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重新加载
          </button>
        </div>
      ) : articles.length === 0 ? (
        <div className="editorial-card rounded-2xl border-dashed border-zinc-300/90 p-14 text-center">
          <div className="w-12 h-12 rounded-2xl bg-zinc-100 text-zinc-500 flex items-center justify-center mx-auto mb-3.5">
            <Send className="w-5 h-5" />
          </div>
          <h3 className="text-base font-semibold text-zinc-900 mb-1.5">
            暂无已发布文章记录
          </h3>
          <p className="text-xs text-zinc-500 mb-6 max-w-sm mx-auto leading-relaxed">
            点击「增量同步已发布列表」拉取微信公众号已发表的图文与永久公开链接（个人号受微信官方接口权限限制除外）。
          </p>
          <button
            type="button"
            onClick={handleSyncFromWechat}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-zinc-200 bg-white rounded-xl text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5 text-emerald-700" /> 立即增量同步
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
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
