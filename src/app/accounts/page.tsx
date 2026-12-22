/**
 * 文件职责：微信公众号授权管理页面（/accounts），采用 Editorial + Modern SaaS 视觉，
 * 展示脱敏后的账号与密钥配置状态，支持绑定新公众号、留空保留原密钥的编辑更新及安全删除。
 */
"use client";

import React, { useState } from "react";
import { useAccount, Account } from "@/context/AccountContext";
import { useFeedback } from "@/components/FeedbackProvider";
import {
  Plus,
  Trash2,
  CheckCircle2,
  Building2,
  Shield,
  ExternalLink,
  RefreshCw,
  Pencil,
  AlertCircle,
  X,
} from "lucide-react";

export default function AccountsPage() {
  const {
    accounts,
    currentAccount,
    loading,
    error,
    setCurrentAccount,
    refreshAccounts,
  } = useAccount();
  const { toast, confirm } = useFeedback();

  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [appid, setAppid] = useState("");
  const [appsecret, setAppsecret] = useState("");
  const [originalId, setOriginalId] = useState("");
  const [accountType, setAccountType] = useState("service");
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editId, setEditId] = useState("");
  const [editAppid, setEditAppid] = useState("");
  const [editName, setEditName] = useState("");
  const [editAppsecret, setEditAppsecret] = useState("");
  const [editOriginalId, setEditOriginalId] = useState("");
  const [editAccountType, setEditAccountType] = useState("service");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const openEditModal = (acc: Account) => {
    setEditId(acc.id);
    setEditAppid(acc.appid);
    setEditName(acc.name);
    setEditAccountType(acc.accountType);
    setEditOriginalId(acc.originalId || "");
    setEditAppsecret("");
    setEditError("");
    setEditModalOpen(true);
  };

  const handleUpdateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) {
      setEditError("公众号名称不能为空");
      return;
    }
    setEditSaving(true);
    setEditError("");
    try {
      const res = await fetch(`/api/accounts/${editId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          accountType: editAccountType,
          originalId: editOriginalId.trim(),
          ...(editAppsecret.trim() ? { appsecret: editAppsecret.trim() } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setEditError(data.message || `更新失败 (HTTP ${res.status})`);
      } else {
        await refreshAccounts();
        setEditModalOpen(false);
        toast.success("公众号配置已更新");
      }
    } catch (err: any) {
      setEditError(`请求错误: ${err?.message || "网络异常"}`);
    } finally {
      setEditSaving(false);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSaving(true);
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          appid,
          appsecret,
          originalId,
          accountType,
          authType: "direct",
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || `添加失败 (HTTP ${res.status})`);
      } else {
        await refreshAccounts();
        setModalOpen(false);
        setName("");
        setAppid("");
        setAppsecret("");
        setOriginalId("");
        toast.success("新公众号绑定成功");
      }
    } catch (err: any) {
      setErrorMsg(`请求错误: ${err?.message || "网络异常"}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string, accName: string) => {
    const confirmed = await confirm({
      title: "移除公众号配置",
      message: `确定要移除公众号「${accName}」吗？移除后该账号在本地的关联草稿记录也将一并清理。`,
      confirmText: "确认移除",
      danger: true,
    });
    if (!confirmed) return;

    setDeletingId(id);
    try {
      const res = await fetch(`/api/accounts/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(`删除失败: ${data.message || `HTTP ${res.status}`}`);
        return;
      }
      await refreshAccounts();
      toast.success(`公众号「${accName}」已移除`);
    } catch (e: any) {
      toast.error(`删除失败: ${e?.message || "网络异常"}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto">
      {/* 头部 */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-6 border-b border-zinc-200/80 mb-7">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">
            公众号管理
          </h1>
          <p className="text-[13px] text-zinc-500 mt-1.5">
            管理已绑定的微信公众号开发者凭据与工作区隔离状态，所有密钥均脱敏存储。
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMsg("");
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 rounded-xl text-sm font-medium text-white transition-colors shadow-sm self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" /> 绑定新公众号
        </button>
      </div>

      {/* 公众号卡片列表 / 加载态 / 错误态 */}
      {loading ? (
        <div className="editorial-card rounded-2xl p-16 text-center text-zinc-400 text-sm">
          正在加载公众号列表...
        </div>
      ) : error ? (
        <div className="editorial-card rounded-2xl border-rose-200/80 p-12 text-center mb-8">
          <AlertCircle className="w-9 h-9 text-rose-600 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-zinc-900 mb-1">加载公众号列表失败</h3>
          <p className="text-xs text-rose-700 mb-5 max-w-md mx-auto">{error}</p>
          <button
            type="button"
            onClick={() => void refreshAccounts()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重新加载
          </button>
        </div>
      ) : accounts.length === 0 ? (
        <div className="editorial-card rounded-2xl border-dashed border-zinc-300/90 p-14 text-center mb-8">
          <div className="w-12 h-12 rounded-2xl bg-zinc-100 text-zinc-500 flex items-center justify-center mx-auto mb-3.5">
            <Building2 className="w-5 h-5" />
          </div>
          <h3 className="text-base font-semibold text-zinc-900 mb-1.5">
            尚未绑定任何公众号
          </h3>
          <p className="text-xs text-zinc-500 mb-6 max-w-sm mx-auto leading-relaxed">
            填写微信公众平台的 AppID 与 AppSecret 后，即可在 Web 后台与 MCP 中统一管理该账号的草稿与发布。
          </p>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" /> 绑定第一个公众号
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-8">
          {accounts.map((acc) => {
            const isSelected = currentAccount?.id === acc.id;
            return (
              <div
                key={acc.id}
                className={`editorial-card editorial-card-hover rounded-2xl p-6 ${
                  isSelected ? "ring-2 ring-emerald-600/20 border-emerald-600/40" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-3 mb-5">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/15 flex items-center justify-center font-semibold text-base flex-shrink-0">
                      {acc.name.slice(0, 1)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-zinc-900 text-[15px] tracking-tight truncate">
                          {acc.name}
                        </h3>
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-zinc-100 text-zinc-700 border border-zinc-200/70">
                          {acc.accountType === "service" ? "服务号" : "订阅号"}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 font-mono mt-0.5 truncate">
                        {acc.appid}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(acc)}
                      className="text-zinc-400 hover:text-zinc-900 p-1.5 rounded-lg hover:bg-zinc-100 transition-colors"
                      title="修改公众号配置"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === acc.id}
                      onClick={() => handleDelete(acc.id, acc.name)}
                      className="text-zinc-400 hover:text-rose-700 p-1.5 rounded-lg hover:bg-rose-50 transition-colors disabled:opacity-40"
                      title="移除公众号"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="space-y-2 text-xs mb-5 bg-[#fafaf8] border border-zinc-100 p-3.5 rounded-xl">
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">原始 ID</span>
                    <span className="font-mono text-zinc-700">
                      {acc.originalId || "未填写"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">授权模式</span>
                    <span className="text-zinc-800 font-medium">
                      {acc.authType === "direct" ? "开发者凭据 (AppSecret)" : "第三方开放平台"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">密钥状态</span>
                    <span
                      className={
                        acc.hasAppsecret
                          ? "text-emerald-800 font-medium"
                          : "text-amber-700 font-medium"
                      }
                    >
                      {acc.hasAppsecret ? "已安全配置（已脱敏）" : "未配置"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">本地文章记录</span>
                    <span className="text-zinc-900 font-semibold tabular-nums">
                      {acc._count?.articles ?? 0} 篇
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  {isSelected ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 ring-1 ring-inset ring-emerald-600/20 px-3 py-1.5 rounded-xl">
                      <CheckCircle2 className="w-3.5 h-3.5" /> 当前工作账号
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentAccount(acc);
                        toast.info(`已切换至公众号「${acc.name}」`);
                      }}
                      className="px-3.5 py-1.5 rounded-xl border border-zinc-200/90 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 transition-colors"
                    >
                      切换为当前账号
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 微信白名单配置提示 */}
      <div className="editorial-card rounded-2xl p-5 bg-[#fafaf8] text-xs text-zinc-600 leading-relaxed">
        <h4 className="font-semibold text-sm mb-2 flex items-center gap-2 text-zinc-900">
          <Shield className="w-4 h-4 text-emerald-700" />
          微信公众平台开发者配置说明
        </h4>
        <ul className="list-disc pl-5 space-y-1.5 text-zinc-600">
          <li>
            使用 <strong className="text-zinc-800">开发者凭证模式 (AppID + AppSecret)</strong>{" "}
            时，请登录{" "}
            <a
              href="https://mp.weixin.qq.com"
              target="_blank"
              rel="noreferrer"
              className="text-emerald-800 font-medium underline underline-offset-2 inline-flex items-center gap-0.5 hover:text-emerald-900"
            >
              微信公众平台 <ExternalLink className="w-3 h-3" />
            </a>{" "}
            — 设置与开发 — 基本配置，将当前服务器的出口 IP 添加至
            <strong className="text-zinc-800">「IP 白名单」</strong>，避免触发 40164 校验失败。
          </li>
          <li>
            接口响应始终执行安全白名单脱敏，服务端绝不向浏览器下发 AppSecret 或 AccessToken 明文。
          </li>
        </ul>
      </div>

      {/* 弹窗：添加公众号 */}
      {modalOpen && (
        <div
          className="fixed inset-0 bg-zinc-950/40 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          onClick={() => !saving && setModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-zinc-200/80"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-zinc-900 tracking-tight">
                  绑定新微信公众号
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  填写公众号开发者凭据以启用草稿与发布接口
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="mb-4 p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleAddAccount} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  公众号名称 <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：技术周刊"
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm editorial-input"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  开发者 AppID <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={appid}
                  onChange={(e) => setAppid(e.target.value.trim())}
                  placeholder="wx 开头的 18 位字符"
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm font-mono editorial-input"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  开发者 AppSecret <span className="text-rose-600">*</span>
                </label>
                <input
                  type="password"
                  required
                  value={appsecret}
                  onChange={(e) => setAppsecret(e.target.value.trim())}
                  placeholder="32 位开发者密钥"
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm font-mono editorial-input"
                />
              </div>

              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                    账号类型
                  </label>
                  <select
                    value={accountType}
                    onChange={(e) => setAccountType(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl text-sm editorial-input"
                  >
                    <option value="service">服务号</option>
                    <option value="subscription">订阅号</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                    原始 ID（选填）
                  </label>
                  <input
                    type="text"
                    value={originalId}
                    onChange={(e) => setOriginalId(e.target.value.trim())}
                    placeholder="gh_xxx"
                    className="w-full px-3.5 py-2.5 rounded-xl text-sm font-mono editorial-input"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 border border-zinc-200 bg-white rounded-xl text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium disabled:opacity-50"
                >
                  {saving ? "保存中..." : "确认绑定"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 弹窗：编辑公众号信息 */}
      {editModalOpen && (
        <div
          className="fixed inset-0 bg-zinc-950/40 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          onClick={() => !editSaving && setEditModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-zinc-200/80"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-zinc-900 tracking-tight">
                  修改公众号配置
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  可修改名称、账号类型及重置 AppSecret（留空保持原密钥）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div className="mb-4 p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl">
                {editError}
              </div>
            )}

            <form onSubmit={handleUpdateAccount} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  公众号名称 <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm editorial-input"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  开发者 AppID（不可修改）
                </label>
                <input
                  type="text"
                  disabled
                  value={editAppid}
                  className="w-full px-3.5 py-2.5 bg-zinc-100 border border-zinc-200 rounded-xl text-sm font-mono text-zinc-500 cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  开发者 AppSecret（留空表示不修改）
                </label>
                <input
                  type="password"
                  value={editAppsecret}
                  onChange={(e) => setEditAppsecret(e.target.value.trim())}
                  placeholder="无需重置密钥请留空"
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm font-mono editorial-input"
                />
              </div>

              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                    账号类型
                  </label>
                  <select
                    value={editAccountType}
                    onChange={(e) => setEditAccountType(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl text-sm editorial-input"
                  >
                    <option value="service">服务号</option>
                    <option value="subscription">订阅号</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                    原始 ID
                  </label>
                  <input
                    type="text"
                    value={editOriginalId}
                    onChange={(e) => setEditOriginalId(e.target.value.trim())}
                    placeholder="gh_xxx"
                    className="w-full px-3.5 py-2.5 rounded-xl text-sm font-mono editorial-input"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="px-4 py-2 border border-zinc-200 bg-white rounded-xl text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium disabled:opacity-50"
                >
                  {editSaving ? "保存中..." : "保存修改"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
