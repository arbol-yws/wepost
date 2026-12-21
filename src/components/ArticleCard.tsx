/**
 * 文件职责：文章/草稿卡片组件，展示内容形态标签、推送与审核发布状态机徽章，
 * 并提供编辑草稿、推送草稿、正式发表、阅读原件与删除等操作（统一使用全局 Toast 与确认框且严格校验 res.ok）。
 */
"use client";

import React, { useState } from "react";
import Link from "next/link";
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
  Pencil,
} from "lucide-react";
import { useFeedback } from "@/components/FeedbackProvider";

/**
 * 卡片渲染所需文章列表项数据结构。
 */
export interface ArticleItem {
  /** 文章主键 ID */
  id: string;
  /** 文章标题 */
  title: string;
  /** 作者署名（可选） */
  author?: string | null;
  /** 文章摘要（可选） */
  digest?: string | null;
  /** 封面图 URL（已过滤微信防盗链外链） */
  coverImageUrl?: string | null;
  /** 微信草稿 media_id 或发布 article_id */
  mediaId?: string | null;
  /** 内容类型（news | newspic | 兼容旧值 draft | freepublish） */
  articleType: string;
  /** 同步与发布状态（local | pushing | pushed | publishing | published | failed） */
  syncStatus: string;
  /** 最近一次失败错误说明 */
  errorMessage?: string | null;
  /** 已发布微信文章永久链接 */
  wechatUrl?: string | null;
  /** 发布时间（可选） */
  publishedAt?: string | null;
  /** 最近更新时间 */
  updatedAt: string;
}

/**
 * 文章卡片组件属性定义。
 */
interface ArticleCardProps {
  /** 当前卡片展示的文章对象 */
  article: ArticleItem;
  /** 操作成功后触发父列表刷新的回调 */
  onRefresh: () => void;
}

/**
 * 渲染单篇草稿或已发布文章卡片。
 * @param props 卡片属性
 * @returns 卡片 JSX
 */
export function ArticleCard({ article, onRefresh }: ArticleCardProps) {
  const { toast, confirm } = useFeedback();
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  // 将 /uploads/<name> 逻辑路径转换为受鉴权预览地址 /api/uploads/<name>
  const resolvedCoverUrl = article.coverImageUrl?.startsWith("/uploads/")
    ? `/api${article.coverImageUrl}`
    : article.coverImageUrl;

  /**
   * 将当前草稿推送或原地更新到微信公众号草稿箱。
   */
  const handlePushToDraft = async () => {
    const confirmed = await confirm({
      title: article.syncStatus === "pushed" ? "更新微信草稿" : "推送到微信草稿箱",
      message: `确定要将《${article.title}》${
        article.syncStatus === "pushed" ? "更新" : "推送"
      }到微信公众号草稿箱吗？`,
      confirmText: article.syncStatus === "pushed" ? "确认更新" : "确认推送",
    });
    if (!confirmed) return;

    setLoadingAction("push");
    try {
      const res = await fetch(`/api/articles/${article.id}/push`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(`推送到草稿箱失败: ${data.message || `HTTP ${res.status}`}`);
      } else {
        toast.success(data.message || "已成功推送到微信公众号草稿箱！");
        onRefresh();
      }
    } catch (err: any) {
      toast.error(`请求异常: ${err?.message || "网络错误"}`);
    } finally {
      setLoadingAction(null);
    }
  };

  /**
   * 提交草稿至微信 freepublish 正式发表审核流程。
   */
  const handlePublish = async () => {
    const confirmed = await confirm({
      title: "提交正式发布",
      message: `确定要正式发布《${article.title}》吗？提交后微信将进行审核并生成公开阅读链接。`,
      confirmText: "确认发布",
    });
    if (!confirmed) return;

    setLoadingAction("publish");
    try {
      const res = await fetch(`/api/articles/${article.id}/publish`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(`发布失败: ${data.message || `HTTP ${res.status}`}`);
      } else {
        toast.success(data.message || "已提交正式发布，微信审核下发中！");
        onRefresh();
      }
    } catch (err: any) {
      toast.error(`请求异常: ${err?.message || "网络错误"}`);
    } finally {
      setLoadingAction(null);
    }
  };

  /**
   * 删除本地文章记录（严格校验 res.ok 并反馈失败原因）。
   */
  const handleDelete = async () => {
    const confirmed = await confirm({
      title: "删除本地记录",
      message: `确定删除《${article.title}》的本地记录吗？此操作不可撤销。`,
      confirmText: "确认删除",
      danger: true,
    });
    if (!confirmed) return;

    setLoadingAction("delete");
    try {
      const res = await fetch(`/api/articles/${article.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(`删除失败: ${data.message || `HTTP ${res.status}`}`);
        return;
      }
      toast.success("文章记录已删除");
      onRefresh();
    } catch (e: any) {
      toast.error(`删除失败: ${e?.message || "网络异常"}`);
    } finally {
      setLoadingAction(null);
    }
  };

  /**
   * 根据文章 syncStatus 渲染对应的状态徽章。
   * @returns 状态徽章 JSX
   */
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
        <span
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800"
          title={article.errorMessage || ""}
        >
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

  const canEdit =
    article.syncStatus !== "published" &&
    article.syncStatus !== "publishing" &&
    article.syncStatus !== "pushing";

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden hover:shadow-md transition-shadow flex flex-col justify-between">
      <div>
        {/* 封面图展示 */}
        {resolvedCoverUrl && !imgError ? (
          <div className="w-full h-44 bg-gray-100 overflow-hidden relative border-b border-gray-100">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolvedCoverUrl}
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
            <div className="flex items-center gap-1.5 flex-wrap">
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
            <span className="text-[11px] text-gray-400 flex items-center gap-1 flex-shrink-0">
              <Clock className="w-3 h-3" />
              {new Date(article.publishedAt || article.updatedAt).toLocaleDateString()}
            </span>
          </div>

          <h3 className="text-base font-semibold text-gray-900 line-clamp-2 leading-snug mb-2 hover:text-emerald-600 transition-colors">
            {canEdit ? (
              <Link href={`/compose/${article.id}`}>{article.title}</Link>
            ) : (
              article.title
            )}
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
        <div className="flex items-center gap-1.5 flex-wrap">
          {canEdit && (
            <Link
              href={`/compose/${article.id}`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
              编辑
            </Link>
          )}

          {article.syncStatus !== "published" && article.syncStatus !== "publishing" && (
            <button
              type="button"
              onClick={handlePushToDraft}
              disabled={loadingAction !== null || article.syncStatus === "pushing"}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 transition-colors disabled:opacity-50"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {loadingAction === "push" || article.syncStatus === "pushing"
                ? "推送中..."
                : article.syncStatus === "pushed"
                ? "更新草稿"
                : "推送草稿"}
            </button>
          )}

          {article.syncStatus === "pushed" && (
            <button
              type="button"
              onClick={handlePublish}
              disabled={loadingAction !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {loadingAction === "publish" ? "发布中..." : "正式发布"}
            </button>
          )}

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
          type="button"
          onClick={handleDelete}
          disabled={loadingAction !== null}
          className="text-gray-400 hover:text-red-500 p-1.5 rounded transition-colors disabled:opacity-40"
          title="删除"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
