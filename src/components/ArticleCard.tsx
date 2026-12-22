/**
 * 文件职责：文章/草稿卡片组件，采用 Editorial + Modern SaaS 克制视觉，
 * 展示内容形态标签、推送与审核发布状态徽章，提供编辑、推送草稿、正式发表、阅读原件、
 * 复制微信永久链接与删除操作（统一使用全局 Toast 与确认框且严格校验 res.ok）。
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
  Copy,
  Check,
} from "lucide-react";
import { useFeedback } from "@/components/FeedbackProvider";

/**
 * 卡片渲染所需文章列表项数据结构。
 */
export interface ArticleItem {
  id: string;
  title: string;
  author?: string | null;
  digest?: string | null;
  coverImageUrl?: string | null;
  mediaId?: string | null;
  articleType: string;
  syncStatus: string;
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
  const { toast, confirm } = useFeedback();
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const [copied, setCopied] = useState(false);

  const resolvedCoverUrl = article.coverImageUrl?.startsWith("/uploads/")
    ? `/api${article.coverImageUrl}`
    : article.coverImageUrl;

  const handleCopyUrl = async () => {
    if (!article.wechatUrl) return;
    try {
      await navigator.clipboard.writeText(article.wechatUrl);
      setCopied(true);
      toast.success("已复制微信永久文章链接");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.info(`微信永久链接: ${article.wechatUrl}`);
    }
  };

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

  const getStatusBadge = () => {
    if (article.syncStatus === "published") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/20">
          <CheckCircle className="w-3 h-3" /> 已发布
        </span>
      );
    }
    if (article.syncStatus === "publishing") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20">
          <Clock className="w-3 h-3" /> 审核发布中
        </span>
      );
    }
    if (article.syncStatus === "pushing") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-600/20">
          <UploadCloud className="w-3 h-3" /> 推送中
        </span>
      );
    }
    if (article.syncStatus === "pushed") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-600/20">
          <UploadCloud className="w-3 h-3" /> 已入微信草稿箱
        </span>
      );
    }
    if (article.syncStatus === "failed") {
      return (
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-600/20"
          title={article.errorMessage || ""}
        >
          <AlertTriangle className="w-3 h-3" /> 推送失败
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-zinc-100 text-zinc-700 ring-1 ring-inset ring-zinc-500/20">
        本地草稿
      </span>
    );
  };

  const canEdit =
    article.syncStatus !== "published" &&
    article.syncStatus !== "publishing" &&
    article.syncStatus !== "pushing";

  return (
    <article className="editorial-card editorial-card-hover rounded-2xl overflow-hidden flex flex-col justify-between">
      <div>
        {/* 封面图或克制的纸质排版页眉 */}
        {resolvedCoverUrl && !imgError ? (
          <div className="w-full h-44 bg-zinc-100 overflow-hidden relative border-b border-zinc-100">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolvedCoverUrl}
              alt={article.title}
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
            />
          </div>
        ) : (
          <div className="w-full px-5 py-3.5 bg-[#fafaf8] border-b border-zinc-100 flex items-center justify-between">
            <div className="flex items-center gap-2 text-zinc-700">
              <span className="w-7 h-7 rounded-lg bg-white border border-zinc-200/80 flex items-center justify-center text-zinc-600">
                {article.articleType === "newspic" ? (
                  <ImageIcon className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-zinc-600" />
                )}
              </span>
              <span className="text-xs font-medium text-zinc-700">
                {article.articleType === "newspic" ? "贴图消息" : "图文文章"}
              </span>
            </div>
            <span className="text-[11px] text-zinc-400 tabular-nums">
              {new Date(article.publishedAt || article.updatedAt).toLocaleDateString("zh-CN")}
            </span>
          </div>
        )}

        <div className="p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-zinc-100 text-zinc-700 border border-zinc-200/70">
                {article.articleType === "newspic" ? "贴图" : "文章"}
              </span>
              {getStatusBadge()}
            </div>
            {resolvedCoverUrl && !imgError && (
              <span className="text-[11px] text-zinc-400 flex items-center gap-1 flex-shrink-0 tabular-nums">
                <Clock className="w-3 h-3" />
                {new Date(article.publishedAt || article.updatedAt).toLocaleDateString("zh-CN")}
              </span>
            )}
          </div>

          <h3 className="text-[15px] font-semibold text-zinc-900 line-clamp-2 leading-snug tracking-tight mb-2">
            {canEdit ? (
              <Link
                href={`/compose/${article.id}`}
                className="hover:text-emerald-800 transition-colors"
              >
                {article.title}
              </Link>
            ) : (
              article.title
            )}
          </h3>

          {article.digest && (
            <p className="text-xs text-zinc-500 line-clamp-2 leading-relaxed mb-3">
              {article.digest}
            </p>
          )}

          {article.author && (
            <div className="flex items-center gap-1.5 text-[11.5px] text-zinc-500">
              <User className="w-3 h-3 text-zinc-400" />
              <span className="truncate">{article.author}</span>
            </div>
          )}

          {article.errorMessage && (
            <div className="mt-3 px-3 py-2 bg-rose-50 border border-rose-200/80 rounded-xl text-[11.5px] text-rose-800 leading-relaxed">
              {article.errorMessage}
            </div>
          )}
        </div>
      </div>

      {/* 底部操作栏 */}
      <div className="px-5 py-3 bg-[#fafaf8]/90 border-t border-zinc-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          {canEdit && (
            <Link
              href={`/compose/${article.id}`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-zinc-200/90 bg-white text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 transition-colors"
            >
              <Pencil className="w-3 h-3" />
              编辑
            </Link>
          )}

          {article.syncStatus !== "published" && article.syncStatus !== "publishing" && (
            <button
              type="button"
              onClick={handlePushToDraft}
              disabled={loadingAction !== null || article.syncStatus === "pushing"}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-700 text-white hover:bg-emerald-800 transition-colors disabled:opacity-50"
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-emerald-700/20 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors disabled:opacity-50"
            >
              <Send className="w-3 h-3" />
              {loadingAction === "publish" ? "发布中..." : "正式发布"}
            </button>
          )}

          {article.wechatUrl && (
            <div className="flex items-center gap-1.5">
              <a
                href={article.wechatUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-emerald-800 bg-emerald-50 hover:bg-emerald-100 ring-1 ring-inset ring-emerald-600/15 px-2.5 py-1.5 rounded-lg font-medium transition-colors"
              >
                <ExternalLink className="w-3 h-3" />
                阅读原件
              </a>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="inline-flex items-center gap-1 text-xs text-zinc-700 bg-white border border-zinc-200/90 hover:bg-zinc-50 px-2.5 py-1.5 rounded-lg font-medium transition-colors"
                title="复制微信永久文章链接"
              >
                {copied ? (
                  <Check className="w-3 h-3 text-emerald-700" />
                ) : (
                  <Copy className="w-3 h-3 text-zinc-500" />
                )}
                {copied ? "已复制" : "复制链接"}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleDelete}
          disabled={loadingAction !== null}
          className="text-zinc-400 hover:text-rose-700 hover:bg-rose-50 p-1.5 rounded-lg transition-colors disabled:opacity-40"
          title="删除本地记录"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </article>
  );
}
