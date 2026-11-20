"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useAccount } from "@/context/AccountContext";
import { ArticleCard, ArticleItem } from "@/components/ArticleCard";
import {
  FileText,
  RefreshCw,
  Plus,
  Search,
  AlertCircle,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Layers,
  Image as ImageIcon,
} from "lucide-react";

export default function DraftsPage() {
  const { currentAccount, loading: accountLoading } = useAccount();
  const [articles, setArticles] = useState<ArticleItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState<"all" | "news" | "newspic">("all");
  const [page, setPage] = useState(1);
  const pageSize = 6;
  const [pagination, setPagination] = useState({
    total: 0,
    totalPages: 1,
    hasMore: false,
  });

  const fetchDrafts = useCallback(async () => {
    if (!currentAccount) return;
    setLoading(true);
    try {
      const url = new URL("/api/articles", window.location.origin);
      url.searchParams.set("accountId", currentAccount.id);
      url.searchParams.set("stage", "draft");
      if (filterType !== "all") {
        url.searchParams.set("type", filterType);
      }
      if (search) url.searchParams.set("search", search);
      url.searchParams.set("page", String(page));
      url.searchParams.set("pageSize", String(pageSize));

      const res = await fetch(url.toString());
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
    } catch (e) {
      console.error("加载草稿失败", e);
    } finally {
      setLoading(false);
    }
  }, [currentAccount, search, filterType, page]);

  useEffect(() => {
    if (currentAccount) {
      fetchDrafts();
    } else {
      setArticles([]);
    }
  }, [currentAccount, fetchDrafts]);

  // 切换筛选类型时重置到第一页
  const handleFilterChange = (type: "all" | "news" | "newspic") => {
    setFilterType(type);
    setPage(1);
  };

  // 从微信拉取同步
  const handleSyncFromWechat = async () => {
    if (!currentAccount) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/accounts/${currentAccount.id}/sync`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(`同步失败: ${data.message}`);
      } else {
        alert(data.message || "同步完成！");
        fetchDrafts();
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
            浏览本地与微信后台草稿，支持一键图片转链并自动同步到微信公众平台草稿箱
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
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
        {/* 快捷筛选 Tab: 全部 / 文章 / 贴图 */}
        <div className="inline-flex p-1 bg-gray-100 rounded-xl gap-1 text-xs font-medium text-gray-600 self-start">
          <button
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

        {/* 搜索框 */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="搜索草稿标题、摘要或作者..."
            className="w-full pl-10 pr-4 py-2 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all shadow-sm"
          />
        </div>
      </div>

      {/* 列表渲染 */}
      {loading ? (
        <div className="p-16 text-center text-gray-400 text-sm">正在加载文章草稿...</div>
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

          {/* 分页控制条 (每页 6 篇) */}
          {pagination.total > 0 && (
            <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-4 p-4 bg-white border border-gray-200 rounded-2xl shadow-sm">
              <span className="text-xs text-gray-500">
                第 <span className="font-semibold text-gray-800">{page}</span> /{" "}
                <span className="font-semibold text-gray-800">{pagination.totalPages}</span> 页 (共{" "}
                <span className="font-semibold text-gray-800">{pagination.total}</span> 篇草稿，每页 6 篇)
              </span>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1 || loading}
                  className="inline-flex items-center gap-1 px-3 py-1.5 border border-gray-200 rounded-xl text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> 上一页
                </button>

                <div className="flex items-center gap-1 px-1">
                  {Array.from({ length: pagination.totalPages }).map((_, idx) => {
                    const pNum = idx + 1;
                    // 最多显示前后邻近的页码
                    if (
                      pNum === 1 ||
                      pNum === pagination.totalPages ||
                      Math.abs(pNum - page) <= 1
                    ) {
                      return (
                        <button
                          key={pNum}
                          onClick={() => setPage(pNum)}
                          className={`w-7 h-7 rounded-lg text-xs font-medium transition-colors ${
                            page === pNum
                              ? "bg-emerald-600 text-white"
                              : "text-gray-600 hover:bg-gray-100"
                          }`}
                        >
                          {pNum}
                        </button>
                      );
                    }
                    if (pNum === page - 2 || pNum === page + 2) {
                      return (
                        <span key={pNum} className="text-xs text-gray-400 px-0.5">
                          ...
                        </span>
                      );
                    }
                    return null;
                  })}
                </div>

                <button
                  onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                  disabled={page >= pagination.totalPages || loading}
                  className="inline-flex items-center gap-1 px-3 py-1.5 border border-gray-200 rounded-xl text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  下一页 <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
