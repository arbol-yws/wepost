/**
 * 文件职责：文章/草稿卡片组件，展示内容形态标签、推送与审核发布状态机徽章，
 * 并提供推送草稿、正式发表、阅读原件与删除等操作。
 */
"use client";

import React, { useState } from "react";
import {
  ExternalLink,
  Send,
  UploadCloud,
  Trash2,
  Clock,
  User,
  AlertTriangle,
  CheckCircle,
  FileText,
  Image as ImageIcon,
} from "lucide-react";

export interface ArticleItem {
  id: string;
  title: string;
  author?: string | null;
  digest?: string | null;
  coverImageUrl?: string | null;
  mediaId?: string | null;
  articleType: string; // draft | freepublish
  syncStatus: string;  // local | pushing | pushed | publishing | published | failed
  errorMessage?: string | null;
  wechatUrl?: string | null;
  publishedAt?: string | null;
  updatedAt: string;
}

interface ArticleCardProps {
  article: ArticleItem;
  onRefresh: () => void;
}

export function ArticleCard({ article, onRefresh }: ArticleCardProps) {
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  // 推送到草稿箱
  const handlePushToDraft = async () => {
    if (!confirm(`确定要将《${article.title}》推送到微信公众号草稿箱吗？`)) return;
    setLoadingAction("push");
    try {
      const res = await fetch(`/api/articles/${article.id}/push`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(`推送到草稿箱失败: ${data.message}`);
      } else {
        alert("已成功推送到微信公众号草稿箱！");
        onRefresh();
      }
    } catch (err: any) {
      alert(`请求异常: ${err.message}`);
    } finally {
      setLoadingAction(null);
    }
  };

  // 提交正式发布
  const handlePublish = async () => {
    if (!confirm(`确定要正式发布《${article.title}》吗？这将向关注者推送或在公众号主页展示。`)) return;
    setLoadingAction("publish");
    try {
      const res = await fetch(`/api/articles/${article.id}/publish`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(`发布失败: ${data.message}`);
      } else {
        alert("已提交正式发布，微信审核下发中！");
        onRefresh();
      }
    } catch (err: any) {
      alert(`请求异常: ${err.message}`);
    } finally {
      setLoadingAction(null);
    }
  };

  // 删除文章
  const handleDelete = async () => {
    if (!confirm(`确定删除《${article.title}》的本地记录吗？`)) return;
    try {
      await fetch(`/api/articles/${article.id}`, { method: "DELETE" });
      onRefresh();
    } catch (e: any) {
      alert(`删除失败: ${e.message}`);
    }
  };

  const getStatusBadge = () => {
    if (article.syncStatus === "published") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">
          <CheckCircle className="w-3 h-3" /> 已发布
        </span>
      );
    }
    if (article.syncStatus === "publishing") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
          <Clock className="w-3 h-3" /> 审核发布中
        </span>
      );
    }
    if (article.syncStatus === "pushing") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800">
          <UploadCloud className="w-3 h-3" /> 推送中
        </span>
      );
    }
    if (article.syncStatus === "pushed") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">
          <UploadCloud className="w-3 h-3" /> 已入微信草稿箱
        </span>
      );
    }
    if (article.syncStatus === "failed") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800" title={article.errorMessage || ""}>
          <AlertTriangle className="w-3 h-3" /> 推送失败
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800">
        本地草稿
      </span>
    );
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden hover:shadow-md transition-shadow flex flex-col justify-between">
      <div>
        {/* 封面图展示 */}
        {article.coverImageUrl && !imgError ? (
          <div className="w-full h-44 bg-gray-100 overflow-hidden relative border-b border-gray-100">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={article.coverImageUrl}
              alt={article.title}
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
            />
          </div>
        ) : (
          <div
            className={`w-full h-20 flex items-center justify-between px-5 border-b border-gray-100 ${
              article.articleType === "newspic"
                ? "bg-gradient-to-r from-purple-50 to-pink-50 text-purple-700"
                : "bg-gradient-to-r from-emerald-50 to-teal-50 text-emerald-800"
            }`}
          >
            <div className="flex items-center gap-2">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                  article.articleType === "newspic"
                    ? "bg-purple-100 text-purple-600"
                    : "bg-emerald-100 text-emerald-700"
                }`}
              >
                {article.articleType === "newspic" ? (
                  <ImageIcon className="w-4 h-4" />
                ) : (
                  <FileText className="w-4 h-4" />
                )}
              </div>
              <span className="text-xs font-semibold">
                {article.articleType === "newspic" ? "小绿书贴图消息" : "微信图文消息"}
              </span>
            </div>
            <span className="text-[11px] opacity-60">
              {article.syncStatus === "pushed" ? "已存入草稿箱" : "本地草稿"}
            </span>
          </div>
        )}

        <div className="p-5">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5">
              {/* 类型标签：文章 / 贴图 */}
              {article.articleType === "newspic" ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  贴图
                </span>
              ) : (
                <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                  文章
                </span>
              )}
              {getStatusBadge()}
            </div>
            <span className="text-[11px] text-gray-400 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {new Date(article.publishedAt || article.updatedAt).toLocaleDateString()}
            </span>
          </div>

          <h3 className="text-base font-semibold text-gray-900 line-clamp-2 leading-snug mb-2 hover:text-emerald-600 transition-colors">
            {article.title}
          </h3>

          {article.digest && (
            <p className="text-xs text-gray-500 line-clamp-2 leading-relaxed mb-3">
              {article.digest}
            </p>
          )}

          {article.author && (
            <div className="flex items-center gap-1 text-xs text-gray-400 mb-2">
              <User className="w-3 h-3" />
              <span>作者: {article.author}</span>
            </div>
          )}

          {article.errorMessage && (
            <div className="mt-2 p-2 bg-red-50 border border-red-200 rounded text-xs text-red-600 leading-tight">
              错误原因: {article.errorMessage}
            </div>
          )}
        </div>
      </div>

      {/* 底部操作工具栏 */}
      <div className="px-5 py-3.5 bg-gray-50/70 border-t border-gray-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {/* 草稿推送到微信 */}
          {article.syncStatus !== "published" && article.syncStatus !== "publishing" && (
            <button
              onClick={handlePushToDraft}
              disabled={loadingAction !== null || article.syncStatus === "pushing"}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 transition-colors disabled:opacity-50"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {loadingAction === "push" || article.syncStatus === "pushing"
                ? "推送中..."
                : article.syncStatus === "pushed"
                ? "更新微信草稿"
                : "推送到草稿箱"}
            </button>
          )}

          {/* 已推送到草稿箱后可执行正式发布 */}
          {article.syncStatus === "pushed" && (
            <button
              onClick={handlePublish}
              disabled={loadingAction !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {loadingAction === "publish" ? "发布中..." : "正式发布"}
            </button>
          )}

          {/* 线上文章查看 */}
          {article.wechatUrl && (
            <a
              href={article.wechatUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-gray-600 hover:text-emerald-600 px-2 py-1.5 font-medium"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              阅读原件
            </a>
          )}
        </div>

        <button
          onClick={handleDelete}
          className="text-gray-400 hover:text-red-500 p-1.5 rounded transition-colors"
          title="删除"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
