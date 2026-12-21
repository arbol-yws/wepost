/**
 * 文件职责：共享图文撰写与草稿编辑组件，同时支撑新建（/compose）与编辑既有草稿（/compose/[id]），
 * 提供左右分栏安全实时预览（经 sanitizePreviewHtml 防 XSS）、封面与正文图片本地上传（对接 /api/upload）、
 * 以及首次保存记录 draftId 避免推送重试重复新建草稿的能力。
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
  Sparkles,
  Upload,
  UploadCloud,
} from "lucide-react";
import { useAccount } from "@/context/AccountContext";
import { useFeedback } from "@/components/FeedbackProvider";
import { sanitizePreviewHtml } from "@/lib/client-sanitize";

/**
 * 图文编辑器组件属性定义。
 */
export interface ComposeEditorProps {
  /** 可选待编辑草稿 ID；传入时自动加载该草稿并进入编辑模式 */
  articleId?: string;
}

/**
 * 图文撰写与草稿编辑主组件。
 * @param props 包含可选 articleId 的属性对象
 * @returns 编辑器页面 JSX
 */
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

  /**
   * 编辑模式下按 articleId 拉取已有草稿详情。
   */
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

  /** 实时清洗后的安全预览 HTML */
  const safePreviewHtml = useMemo(
    () => sanitizePreviewHtml(contentHtml),
    [contentHtml]
  );

  /** 封面预览地址（兼容 /uploads/... 逻辑路径） */
  const resolvedCoverPreview = coverImageUrl.startsWith("/uploads/")
    ? `/api${coverImageUrl}`
    : coverImageUrl;

  /**
   * 调用 /api/upload 上传本地图片文件并返回可预览且可推微信的相对地址。
   * @param file 用户选择的本地图片文件
   * @returns 服务端返回的 previewUrl（或 relativePath）
   */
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

  /**
   * 处理封面图本地文件选择上传。
   * @param e 文件输入变更事件
   */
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

  /**
   * 处理正文配图本地上传并将 `<img>` 标签插入当前光标位置（或末尾）。
   * @param e 文件输入变更事件
   */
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

  /**
   * 校验表单并通过 POST（首次新建）或 PUT（后续更新）持久化草稿。
   * @returns 已保存的本地文章 ID
   */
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

  /**
   * 保存或更新为本地草稿并返回草稿箱。
   */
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

  /**
   * 保存/更新本地草稿并推送至微信公众号草稿箱（失败可原地修改后重试不产生重复草稿）。
   */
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
    return <div className="p-8 text-sm text-gray-500">正在加载草稿内容...</div>;
  }

  if (loadError) {
    return (
      <div className="bg-white rounded-2xl border border-red-200 p-10 text-center max-w-xl mx-auto mt-10 shadow-sm">
        <div className="w-14 h-14 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4">
          <AlertCircle className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-bold text-gray-900 mb-2">无法加载草稿</h2>
        <p className="text-xs text-red-600 mb-6">{loadError}</p>
        <div className="flex justify-center gap-3">
          <Link
            href="/"
            className="px-4 py-2 border border-gray-200 rounded-xl text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            返回草稿箱
          </Link>
          <button
            type="button"
            onClick={() => void loadDraft()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-medium hover:bg-emerald-700"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重新加载
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto">
      {/* 头部导航与操作 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-gray-200 mb-6">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 transition-colors"
            title="返回草稿箱"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">
              {isEditMode ? "编辑文章草稿" : "撰写并推送图文"}
            </h1>
            <p className="text-xs text-gray-500">
              当前推送目标：
              <span className="font-semibold text-emerald-600 ml-1">
                {currentAccount ? currentAccount.name : "未选择公众号"}
              </span>
              {draftId && (
                <span className="ml-2 text-gray-400">
                  (草稿 ID: {draftId.slice(0, 8)}...)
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
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-gray-200 bg-white rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50 shadow-sm"
          >
            <Save className="w-4 h-4 text-gray-500" />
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
            className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-600 rounded-xl text-sm font-medium text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 shadow-sm"
          >
            <UploadCloud className="w-4 h-4" />
            {submitting === "push"
              ? "正在转换与推送..."
              : isEditMode
              ? "保存并推送到微信"
              : "直接推送到微信草稿箱"}
          </button>
        </div>
      </div>

      {/* 基础元信息与封面设置 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        <div className="lg:col-span-2 bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-4">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              文章标题 <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="请输入微信公众号文章标题（必填）"
              className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-base font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                作者 (选填)
              </label>
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="文章作者签名"
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                原文链接 (选填)
              </label>
              <input
                type="url"
                value={contentSourceUrl}
                onChange={(e) => setContentSourceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              文章摘要 (选填，留空时微信自动截取正文前 54 字)
            </label>
            <textarea
              value={digest}
              onChange={(e) => setDigest(e.target.value)}
              rows={2}
              placeholder="输入展示在聊天分享和公众号列表中的摘要"
              className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
          </div>
        </div>

        {/* 右侧封面与互动开关 */}
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-emerald-600" />
                封面设置
              </h3>
              <button
                type="button"
                disabled={uploadingCover}
                onClick={() => coverFileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-xs font-medium transition-colors disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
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
              placeholder="输入公开图片链接或点击右上角本地上传"
              className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 mb-3"
            />

            {resolvedCoverPreview ? (
              <div className="rounded-lg overflow-hidden border border-gray-200 h-28 bg-gray-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={resolvedCoverPreview}
                  alt="封面预览"
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="h-20 bg-gray-50 border border-dashed border-gray-200 rounded-lg flex items-center justify-center text-xs text-gray-400">
                未设置封面（推送时自动提取正文首图）
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-3">
            <h3 className="text-sm font-semibold text-gray-900">公众号功能设置</h3>
            <label className="flex items-center justify-between text-xs text-gray-700 cursor-pointer">
              <span>开启读者留言</span>
              <input
                type="checkbox"
                checked={needOpenComment}
                onChange={(e) => setNeedOpenComment(e.target.checked)}
                className="w-4 h-4 text-emerald-600 rounded border-gray-300 focus:ring-emerald-500"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-gray-700 cursor-pointer">
              <span>仅粉丝可留言</span>
              <input
                type="checkbox"
                checked={onlyFansCanComment}
                onChange={(e) => setOnlyFansCanComment(e.target.checked)}
                className="w-4 h-4 text-emerald-600 rounded border-gray-300 focus:ring-emerald-500"
              />
            </label>
          </div>
        </div>
      </div>

      {/* 左右分栏正文编辑与实时安全预览 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 左侧源码编辑区 */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <label className="text-xs font-semibold text-gray-700">
              正文 HTML / 排版内容 <span className="text-red-500">*</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={uploadingBodyImg}
                onClick={() => bodyFileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 text-xs font-medium transition-colors disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-emerald-600" />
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
            placeholder="请输入标准 HTML 正文内容（支持点击右上角“插入本地图片”或外链图片，推送时自动转存至微信 CDN）"
            className="w-full flex-1 p-4 font-mono text-xs bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 leading-relaxed resize-y"
          />
        </div>

        {/* 右侧实时安全预览区 */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-emerald-600" />
              实时排版预览（已启用 XSS 净化）
            </span>
            <span className="text-[11px] text-gray-400 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-emerald-500" /> 推送时自动注入微信样式
            </span>
          </div>

          <div className="flex-1 min-h-[360px] max-h-[540px] overflow-y-auto rounded-lg border border-gray-100 bg-slate-50/60 p-5">
            {title.trim() && (
              <h2 className="text-lg font-bold text-gray-900 mb-3 pb-2 border-b border-gray-200">
                {title}
              </h2>
            )}
            {safePreviewHtml.trim() ? (
              <div
                className="prose prose-sm max-w-none text-gray-800 [&_img]:max-w-full [&_img]:rounded-lg [&_img]:my-3 [&_h1]:text-xl [&_h1]:font-bold [&_h1]:my-3 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:my-3 [&_p]:mb-3 [&_p]:leading-relaxed [&_blockquote]:border-l-4 [&_blockquote]:border-emerald-500 [&_blockquote]:bg-gray-100 [&_blockquote]:px-3 [&_blockquote]:py-2 [&_blockquote]:my-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
                dangerouslySetInnerHTML={{ __html: safePreviewHtml }}
              />
            ) : (
              <div className="h-full min-h-[260px] flex items-center justify-center text-xs text-gray-400">
                在左侧输入正文内容后，此处将实时渲染预览效果
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
