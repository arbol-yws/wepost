"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useAccount } from "@/context/AccountContext";
import {
  UploadCloud,
  Save,
  ArrowLeft,
  Sparkles,
  Image as ImageIcon,
  CheckCircle,
  HelpCircle,
} from "lucide-react";
import Link from "next/link";

export default function ComposePage() {
  const router = useRouter();
  const { currentAccount } = useAccount();

  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [digest, setDigest] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [contentSourceUrl, setContentSourceUrl] = useState("");
  const [contentHtml, setContentHtml] = useState(`<h2>欢迎使用 WePost 微信自动化发布</h2>
<p>本系统支持将图文快速推送到微信公众平台草稿箱。在推送过程中，系统会<strong>自动完成以下处理</strong>：</p>
<ul>
  <li>自动解析正文中的所有图片并转存到微信专用 CDN，免除防盗链困扰；</li>
  <li>自动将样式内联化，保留优雅排版；</li>
  <li>自动提取并生成微信封面素材 (thumb_media_id)。</li>
</ul>
<blockquote>小提示：正文中直接插入外链图片（如 https://picsum.photos/800/400 ），系统会在推送到草稿箱时自动上传并替换！</blockquote>
<p><img src="https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=80" alt="示例图片" /></p>
<p>您可以直接在此修改正文内容，编写完成后点击右上角的“直接推送到微信草稿箱”即可。</p>`);

  const [needOpenComment, setNeedOpenComment] = useState(true);
  const [onlyFansCanComment, setOnlyFansCanComment] = useState(false);
  const [submitting, setSubmitting] = useState<string | null>(null);

  // 保存为本地草稿
  const handleSaveLocal = async () => {
    if (!currentAccount) {
      alert("请先选择公众号！");
      return;
    }
    if (!title.trim()) {
      alert("请输入文章标题！");
      return;
    }

    setSubmitting("local");
    try {
      const res = await fetch("/api/articles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: currentAccount.id,
          title,
          author,
          digest,
          coverImageUrl: coverImageUrl || null,
          contentSourceUrl: contentSourceUrl || null,
          contentHtml,
          needOpenComment: needOpenComment ? 1 : 0,
          onlyFansCanComment: onlyFansCanComment ? 1 : 0,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(`保存失败: ${data.message}`);
      } else {
        alert("已保存为本地草稿！");
        router.push("/");
      }
    } catch (e: any) {
      alert(`保存异常: ${e.message}`);
    } finally {
      setSubmitting(null);
    }
  };

  // 直接推送到微信草稿箱
  const handlePushToWechat = async () => {
    if (!currentAccount) {
      alert("请先选择公众号！");
      return;
    }
    if (!title.trim()) {
      alert("请输入文章标题！");
      return;
    }

    setSubmitting("push");
    try {
      // 1. 先保存文章
      const saveRes = await fetch("/api/articles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: currentAccount.id,
          title,
          author,
          digest,
          coverImageUrl: coverImageUrl || null,
          contentSourceUrl: contentSourceUrl || null,
          contentHtml,
          needOpenComment: needOpenComment ? 1 : 0,
          onlyFansCanComment: onlyFansCanComment ? 1 : 0,
        }),
      });

      const saveData = await saveRes.json();
      if (!saveRes.ok || !saveData.success) {
        alert(`保存草稿失败: ${saveData.message}`);
        return;
      }

      const articleId = saveData.data.id;

      // 2. 调用微信推送接口
      const pushRes = await fetch(`/api/articles/${articleId}/push`, {
        method: "POST",
      });
      const pushData = await pushRes.json();

      if (!pushRes.ok || !pushData.success) {
        alert(`推送到草稿箱失败: ${pushData.message}`);
      } else {
        alert("🎉 成功推送到微信公众平台草稿箱！微信 media_id: " + pushData.data.mediaId);
        router.push("/");
      }
    } catch (e: any) {
      alert(`推送异常: ${e.message}`);
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto">
      {/* 头部导航与操作 */}
      <div className="flex items-center justify-between pb-6 border-b border-gray-200 mb-8">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">撰写并推送图文</h1>
            <p className="text-xs text-gray-500">
              当前推送目标：
              <span className="font-semibold text-emerald-600 ml-1">
                {currentAccount ? currentAccount.name : "未选择公众号"}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleSaveLocal}
            disabled={submitting !== null}
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-gray-200 bg-white rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50 shadow-sm"
          >
            <Save className="w-4 h-4 text-gray-500" />
            {submitting === "local" ? "保存中..." : "存为本地草稿"}
          </button>

          <button
            onClick={handlePushToWechat}
            disabled={submitting !== null}
            className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-600 rounded-xl text-sm font-medium text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 shadow-sm"
          >
            <UploadCloud className="w-4 h-4" />
            {submitting === "push" ? "正在转换与推送到微信..." : "直接推送到微信草稿箱"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* 左侧主要内容编辑 */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm space-y-4">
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

            <div className="grid grid-cols-2 gap-4">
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
                文章摘要 (选填，留空时微信自动截取正文前54字)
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

          {/* 正文输入与实时预览 */}
          <div className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <label className="text-xs font-semibold text-gray-700">
                正文 HTML / 排版内容 <span className="text-red-500">*</span>
              </label>
              <span className="text-[11px] text-gray-400">
                支持标准 HTML 与内嵌图片，系统会在推送时自动完成图片转存
              </span>
            </div>
            <textarea
              value={contentHtml}
              onChange={(e) => setContentHtml(e.target.value)}
              rows={14}
              className="w-full p-4 font-mono text-xs bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 leading-relaxed"
            />
          </div>
        </div>

        {/* 右侧设置面板 */}
        <div className="space-y-6">
          {/* 封面图设置 */}
          <div className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm">
            <h3 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4 text-emerald-600" />
              封面设置
            </h3>
            <p className="text-xs text-gray-500 mb-3">
              可提供图片公开外链，推送时将自动转为微信永久封面素材；留空时将自动提取正文首图。
            </p>
            <input
              type="url"
              value={coverImageUrl}
              onChange={(e) => setCoverImageUrl(e.target.value)}
              placeholder="https://.../cover.jpg"
              className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 mb-3"
            />
            {coverImageUrl ? (
              <div className="rounded-lg overflow-hidden border border-gray-200 h-32 bg-gray-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={coverImageUrl}
                  alt="封面预览"
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="h-24 bg-gray-50 border border-dashed border-gray-200 rounded-lg flex items-center justify-center text-xs text-gray-400">
                未设置封面 (自动提取正文图)
              </div>
            )}
          </div>

          {/* 微信互动配置 */}
          <div className="bg-white rounded-xl border border-gray-200 p-6 shadow-sm space-y-4">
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

          {/* 自动处理特性说明卡片 */}
          <div className="bg-emerald-50/70 border border-emerald-100 rounded-xl p-5 text-xs text-emerald-900 leading-relaxed">
            <div className="font-semibold mb-2 flex items-center gap-1.5 text-emerald-800">
              <Sparkles className="w-4 h-4" /> 微信自动化发布机制
            </div>
            <ul className="space-y-1.5 list-disc pl-4 text-emerald-700">
              <li>外部图文中的图片会自动下载并上传至微信 CDN；</li>
              <li>微信防盗链白名单机制自动规避；</li>
              <li>生成合法 <code>thumb_media_id</code> 封面标识；</li>
              <li>直接入库微信官方草稿箱，后续可在微信后台直接扫码群发。</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
