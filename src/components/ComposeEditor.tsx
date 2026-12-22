/**
 * 文件职责：共享图文撰写与草稿编辑工作台组件（支持 /compose 与 /compose/[id]），
 * 采用 Editorial + Modern SaaS 双栏创作体验，提供 XSS 净化实时预览、封面与正文图片上传，
 * 以及首次保存记录 draftId 防止重试重复新建草稿。
 */
"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  Image as ImageIcon,
  RefreshCw,
  Save,
  ShieldCheck,
  Upload,
  UploadCloud,
} from "lucide-react";
import { useAccount } from "@/context/AccountContext";
import { useFeedback } from "@/components/FeedbackProvider";
import { sanitizePreviewHtml } from "@/lib/client-sanitize";

export interface ComposeEditorProps {
  articleId?: string;
}

export function ComposeEditor({ articleId }: ComposeEditorProps) {
  const router = useRouter();
  const { currentAccount } = useAccount();
  const { toast } = useFeedback();

  const isEditMode = Boolean(articleId);
  const [draftId, setDraftId] = useState<string | null>(articleId ?? null);
  const [boundAccountId, setBoundAccountId] = useState<string | null>(null);
  const [loadingDraft, setLoadingDraft] = useState(isEditMode);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [digest, setDigest] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [contentSourceUrl, setContentSourceUrl] = useState("");
  const [contentHtml, setContentHtml] = useState("");
  const [needOpenComment, setNeedOpenComment] = useState(true);
  const [onlyFansCanComment, setOnlyFansCanComment] = useState(false);

  const [submitting, setSubmitting] = useState<"local" | "push" | null>(null);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingBodyImg, setUploadingBodyImg] = useState(false);

  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const bodyFileInputRef = useRef<HTMLInputElement | null>(null);
  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const loadDraft = useCallback(async () => {
    if (!articleId) return;
    setLoadingDraft(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/articles/${articleId}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.data) {
        setLoadError(data.message || `加载草稿详情失败 (HTTP ${res.status})`);
        return;
      }

      const art = data.data;
      setDraftId(art.id);
      setBoundAccountId(art.accountId);
      setTitle(art.title || "");
      setAuthor(art.author || "");
      setDigest(art.digest || "");
      setCoverImageUrl(art.coverImageUrl || "");
      setContentSourceUrl(art.contentSourceUrl || "");
      setContentHtml(art.contentHtml || "");
      setNeedOpenComment(art.needOpenComment !== 0);
      setOnlyFansCanComment(art.onlyFansCanComment === 1);
    } catch (e: any) {
      setLoadError(`网络异常，无法加载草稿：${e?.message || "请重试"}`);
    } finally {
      setLoadingDraft(false);
    }
  }, [articleId]);

  useEffect(() => {
    if (articleId) {
      void loadDraft();
    }
  }, [articleId, loadDraft]);

  const safePreviewHtml = useMemo(
    () => sanitizePreviewHtml(contentHtml),
    [contentHtml]
  );

  const resolvedCoverPreview = coverImageUrl.startsWith("/uploads/")
    ? `/api${coverImageUrl}`
    : coverImageUrl;

  const uploadLocalImage = async (file: File): Promise<string> => {
    const formData = new FormData();
    formData.append("file", file);

    const res = await fetch("/api/upload", {
      method: "POST",
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success || !data.data) {
      throw new Error(data.message || `图片上传失败 (HTTP ${res.status})`);
    }
    return data.data.previewUrl || data.data.relativePath;
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingCover(true);
    try {
      const url = await uploadLocalImage(file);
      setCoverImageUrl(url);
      toast.success("封面图上传成功");
    } catch (err: any) {
      toast.error(err?.message || "封面图上传失败");
    } finally {
      setUploadingCover(false);
    }
  };

  const handleBodyImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingBodyImg(true);
    try {
      const url = await uploadLocalImage(file);
      const safeAlt = file.name.replace(/["<>]/g, "").slice(0, 40) || "配图";
      const snippet = `\n<p><img src="${url}" alt="${safeAlt}" /></p>\n`;

      const textarea = editorTextareaRef.current;
      if (textarea) {
        const start = textarea.selectionStart ?? contentHtml.length;
        const end = textarea.selectionEnd ?? contentHtml.length;
        const next = contentHtml.slice(0, start) + snippet + contentHtml.slice(end);
        setContentHtml(next);
      } else {
        setContentHtml((prev) => prev + snippet);
      }
      toast.success("正文图片上传成功，已插入到编辑区");
    } catch (err: any) {
      toast.error(err?.message || "正文图片上传失败");
    } finally {
      setUploadingBodyImg(false);
    }
  };

  const upsertLocalDraft = async (): Promise<string> => {
    const targetAccountId = boundAccountId || currentAccount?.id;
    if (!targetAccountId) {
      throw new Error("请先选择目标微信公众号");
    }
    if (!title.trim()) {
      throw new Error("请输入文章标题");
    }
    if (!contentHtml.trim()) {
      throw new Error("请输入文章正文内容");
    }

    const payload = {
      accountId: targetAccountId,
      title: title.trim(),
      author: author.trim(),
      digest: digest.trim(),
      coverImageUrl: coverImageUrl.trim() || null,
      contentSourceUrl: contentSourceUrl.trim() || null,
      contentHtml,
      needOpenComment: needOpenComment ? 1 : 0,
      onlyFansCanComment: onlyFansCanComment ? 1 : 0,
    };

    const targetUrl = draftId ? `/api/articles/${draftId}` : "/api/articles";
    const method = draftId ? "PUT" : "POST";

    const res = await fetch(targetUrl, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success || !data.data) {
      throw new Error(data.message || `保存草稿失败 (HTTP ${res.status})`);
    }

    const savedId = String(data.data.id);
    if (!draftId) {
      setDraftId(savedId);
    }
    return savedId;
  };

  const handleSaveLocal = async () => {
    setSubmitting("local");
    try {
      await upsertLocalDraft();
      toast.success(isEditMode ? "草稿修改已保存" : "已保存为本地草稿");
      router.push("/");
    } catch (e: any) {
      toast.error(e?.message || "保存草稿失败");
    } finally {
      setSubmitting(null);
    }
  };

  const handlePushToWechat = async () => {
    setSubmitting("push");
    try {
      const savedId = await upsertLocalDraft();

      const pushRes = await fetch(`/api/articles/${savedId}/push`, {
        method: "POST",
      });
      const pushData = await pushRes.json().catch(() => ({}));

      if (!pushRes.ok || !pushData.success) {
        toast.error(
          `推送到草稿箱失败（本地草稿已保存，可直接修改后重试）: ${
            pushData.message || `HTTP ${pushRes.status}`
          }`
        );
      } else {
        toast.success(
          pushData.message ||
            `成功推送到微信公众平台草稿箱（media_id: ${pushData.data?.mediaId || ""}）`
        );
        router.push("/");
      }
    } catch (e: any) {
      toast.error(e?.message || "推送草稿失败");
    } finally {
      setSubmitting(null);
    }
  };

  if (loadingDraft) {
    return (
      <div className="py-16 text-center text-sm text-zinc-400">正在加载草稿内容...</div>
    );
  }

  if (loadError) {
    return (
      <div className="editorial-card rounded-2xl border-rose-200/80 p-10 text-center max-w-lg mx-auto mt-10">
        <div className="w-12 h-12 bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/15 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h2 className="text-base font-semibold text-zinc-900 mb-1.5">无法加载草稿</h2>
        <p className="text-xs text-rose-700 mb-6">{loadError}</p>
        <div className="flex justify-center gap-2.5">
          <Link
            href="/"
            className="px-4 py-2 border border-zinc-200 bg-white rounded-xl text-xs font-medium text-zinc-700 hover:bg-zinc-50"
          >
            返回草稿箱
          </Link>
          <button
            type="button"
            onClick={() => void loadDraft()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重新加载
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto">
      {/* 顶部导航与操作条 */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-6 border-b border-zinc-200/80 mb-6">
        <div className="flex items-start gap-3">
          <Link
            href="/"
            className="mt-0.5 p-2 rounded-xl border border-zinc-200/90 bg-white text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 transition-colors"
            title="返回草稿箱"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">
              {isEditMode ? "编辑文章草稿" : "撰写与排版"}
            </h1>
            <p className="text-xs text-zinc-500 mt-1 flex items-center gap-2 flex-wrap">
              <span>
                目标公众号：
                <span className="font-medium text-emerald-800 ml-1">
                  {currentAccount ? currentAccount.name : "未选择公众号"}
                </span>
              </span>
              {draftId && (
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-zinc-100 text-zinc-500">
                  ID: {draftId.slice(0, 10)}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleSaveLocal}
            disabled={submitting !== null}
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-zinc-200/90 bg-white rounded-xl text-sm font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 transition-colors disabled:opacity-50"
          >
            <Save className="w-4 h-4 text-zinc-500" />
            {submitting === "local"
              ? "保存中..."
              : isEditMode
              ? "保存修改"
              : "存为本地草稿"}
          </button>

          <button
            type="button"
            onClick={handlePushToWechat}
            disabled={submitting !== null}
            className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 rounded-xl text-sm font-medium text-white transition-colors disabled:opacity-50 shadow-sm"
          >
            <UploadCloud className="w-4 h-4" />
            {submitting === "push"
              ? "正在转换与推送..."
              : isEditMode
              ? "保存并推送到微信"
              : "推送到微信草稿箱"}
          </button>
        </div>
      </div>

      {/* 元信息与封面设置 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 mb-6">
        <div className="lg:col-span-2 editorial-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1.5">
              文章标题 <span className="text-rose-600">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="输入文章标题..."
              className="w-full px-4 py-2.5 rounded-xl text-base font-semibold editorial-input"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                作者署名（选填）
              </label>
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="留空则不填作者"
                className="w-full px-3.5 py-2 rounded-xl text-sm editorial-input"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                原文链接（选填）
              </label>
              <input
                type="url"
                value={contentSourceUrl}
                onChange={(e) => setContentSourceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3.5 py-2 rounded-xl text-sm editorial-input"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1.5">
              文章摘要（选填，留空由微信自动截取正文前 54 字）
            </label>
            <textarea
              value={digest}
              onChange={(e) => setDigest(e.target.value)}
              rows={2}
              placeholder="输入展示在分享卡片和列表中的简短摘要"
              className="w-full px-3.5 py-2 rounded-xl text-sm editorial-input"
            />
          </div>
        </div>

        {/* 右侧封面与互动开关 */}
        <div className="space-y-5">
          <div className="editorial-card rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold text-zinc-900 flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-emerald-700" />
                封面图设置
              </h3>
              <button
                type="button"
                disabled={uploadingCover}
                onClick={() => coverFileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/15 hover:bg-emerald-100 text-xs font-medium transition-colors disabled:opacity-50"
              >
                <Upload className="w-3 h-3" />
                {uploadingCover ? "上传中..." : "本地上传"}
              </button>
              <input
                ref={coverFileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                onChange={handleCoverUpload}
              />
            </div>

            <input
              type="text"
              value={coverImageUrl}
              onChange={(e) => setCoverImageUrl(e.target.value)}
              placeholder="输入公开图片 URL 或点击上传"
              className="w-full px-3 py-2 rounded-xl text-xs editorial-input mb-3"
            />

            {resolvedCoverPreview ? (
              <div className="rounded-xl overflow-hidden border border-zinc-200/80 h-28 bg-zinc-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={resolvedCoverPreview}
                  alt="封面预览"
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="h-24 bg-[#fafaf8] border border-dashed border-zinc-200 rounded-xl flex items-center justify-center text-xs text-zinc-400 px-4 text-center">
                未设置封面（推送时自动提取正文首图）
              </div>
            )}
          </div>

          <div className="editorial-card rounded-2xl p-5 space-y-3">
            <h3 className="text-xs font-semibold text-zinc-900">互动与留言</h3>
            <label className="flex items-center justify-between text-xs text-zinc-700 cursor-pointer">
              <span>开启读者留言</span>
              <input
                type="checkbox"
                checked={needOpenComment}
                onChange={(e) => setNeedOpenComment(e.target.checked)}
                className="w-4 h-4 text-emerald-700 rounded border-zinc-300 focus:ring-emerald-600"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-zinc-700 cursor-pointer">
              <span>仅关注粉丝可留言</span>
              <input
                type="checkbox"
                checked={onlyFansCanComment}
                onChange={(e) => setOnlyFansCanComment(e.target.checked)}
                className="w-4 h-4 text-emerald-700 rounded border-zinc-300 focus:ring-emerald-600"
              />
            </label>
          </div>
        </div>
      </div>

      {/* 左右分栏正文编辑与实时预览 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 左侧编辑区 */}
        <div className="editorial-card rounded-2xl p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <label className="text-xs font-semibold text-zinc-800">
              正文 HTML / 排版内容 <span className="text-rose-600">*</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={uploadingBodyImg}
                onClick={() => bodyFileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 text-xs font-medium transition-colors disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-emerald-700" />
                {uploadingBodyImg ? "上传中..." : "插入本地图片"}
              </button>
              <input
                ref={bodyFileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                onChange={handleBodyImageUpload}
              />
            </div>
          </div>

          <textarea
            ref={editorTextareaRef}
            value={contentHtml}
            onChange={(e) => setContentHtml(e.target.value)}
            rows={18}
            placeholder="输入标准 HTML 正文内容，支持插入本地图片或公网图片链接，推送微信时自动转链至微信 CDN..."
            className="w-full flex-1 p-4 font-mono text-xs rounded-xl editorial-input leading-relaxed resize-y"
          />
        </div>

        {/* 右侧实时安全预览区 */}
        <div className="editorial-card rounded-2xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-emerald-700" />
              实时阅读预览
            </span>
            <span className="text-[11px] text-zinc-500 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
              已启用 XSS 净化 · 推送自动内联样式
            </span>
          </div>

          <div className="flex-1 min-h-[380px] max-h-[560px] overflow-y-auto rounded-xl border border-zinc-200/70 bg-[#fafaf8] p-6">
            {title.trim() && (
              <div className="mb-4 pb-3 border-b border-zinc-200/80">
                <h2 className="text-lg font-semibold text-zinc-900 leading-snug tracking-tight">
                  {title}
                </h2>
                {author.trim() && (
                  <p className="text-xs text-zinc-500 mt-1.5">{author}</p>
                )}
              </div>
            )}
            {safePreviewHtml.trim() ? (
              <div
                className="prose prose-sm max-w-none text-zinc-800 [&_img]:max-w-full [&_img]:rounded-xl [&_img]:my-3 [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:my-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:my-3 [&_p]:mb-3 [&_p]:leading-relaxed [&_blockquote]:border-l-2 [&_blockquote]:border-emerald-700 [&_blockquote]:bg-white [&_blockquote]:px-3.5 [&_blockquote]:py-2.5 [&_blockquote]:rounded-r-lg [&_blockquote]:my-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
                dangerouslySetInnerHTML={{ __html: safePreviewHtml }}
              />
            ) : (
              <div className="h-full min-h-[280px] flex items-center justify-center text-xs text-zinc-400">
                在左侧输入正文内容后，此处将实时呈现阅读预览
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
