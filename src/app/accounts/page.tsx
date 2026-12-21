/**
 * 文件职责：微信公众号授权管理页面（/accounts），
 * 展示脱敏后的账号与密钥配置状态、加载错误态与「重新加载」按钮，
 * 支持绑定新公众号、留空保留原密钥的编辑更新及带 res.ok 严格校验的删除操作。
 */
"use client";

import React, { useState } from "react";
import { useAccount, Account } from "@/context/AccountContext";
import { useFeedback } from "@/components/FeedbackProvider";
import {
  Plus,
  Trash2,
  CheckCircle2,
  Key,
  Shield,
  ExternalLink,
  RefreshCw,
  Pencil,
  AlertCircle,
} from "lucide-react";

/**
 * 公众号授权管理页面组件。
 * @returns 公众号管理页面 JSX
 */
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

  // 修改/改名模态框状态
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

  /**
   * 打开编辑弹窗并预填当前公众号非敏感配置。
   * @param acc 目标公众号安全 DTO
   */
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

  /**
   * 提交公众号信息更新（appsecret 留空表示不修改原密钥）。
   * @param e 表单提交事件
   */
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

  /**
   * 提交绑定新公众号配置。
   * @param e 表单提交事件
   */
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

  /**
   * 删除指定公众号配置（带统一确认弹窗与 res.ok 严格校验）。
   * @param id 公众号内部 ID
   * @param accName 公众号名称
   */
  const handleDelete = async (id: string, accName: string) => {
    const confirmed = await confirm({
      title: "移除公众号配置",
      message: `确定要移除公众号【${accName}】吗？移除后该账号在本地的关联草稿记录也将一并清理。`,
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
      toast.success(`公众号【${accName}】已移除`);
    } catch (e: any) {
      toast.error(`删除失败: ${e?.message || "网络异常"}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto">
      {/* 头部 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-gray-200 mb-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">公众号授权管理</h1>
          <p className="text-xs text-gray-500 mt-1">
            管理所有绑定的公众号凭据与授权状态，支持多账号独立隔离与随时切换
          </p>
        </div>

        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 rounded-xl text-sm font-medium text-white hover:bg-emerald-700 transition-colors shadow-sm self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" /> 绑定新公众号
        </button>
      </div>

      {/* 公众号卡片列表 / 加载态 / 错误态 */}
      {loading ? (
        <div className="p-16 text-center text-gray-400 text-sm">正在加载公众号列表...</div>
      ) : error ? (
        <div className="bg-white rounded-2xl border border-red-200 p-12 text-center mb-10">
          <AlertCircle className="w-10 h-10 text-red-500 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-gray-800 mb-1">加载公众号列表失败</h3>
          <p className="text-xs text-red-600 mb-5 max-w-md mx-auto">{error}</p>
          <button
            type="button"
            onClick={() => void refreshAccounts()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-medium hover:bg-emerald-700"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重新加载
          </button>
        </div>
      ) : accounts.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-16 text-center mb-12">
          <Key className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-gray-700 mb-1">尚未添加任何公众号</h3>
          <p className="text-xs text-gray-400 mb-5 max-w-sm mx-auto">
            通过填写微信公众平台的 AppID 与 AppSecret，即可将公众号接入本系统进行自动化管理与推流。
          </p>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700"
          >
            <Plus className="w-3.5 h-3.5" /> 立即接入第一个公众号
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-12">
          {accounts.map((acc) => {
            const isSelected = currentAccount?.id === acc.id;
            return (
              <div
                key={acc.id}
                className={`bg-white rounded-xl border p-6 transition-all ${
                  isSelected
                    ? "border-emerald-500 ring-2 ring-emerald-500/10 shadow-sm"
                    : "border-gray-200 hover:border-gray-300 shadow-sm"
                }`}
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-emerald-100/70 text-emerald-700 flex items-center justify-center font-bold text-lg">
                      {acc.name.slice(0, 1)}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold text-gray-900 text-base">{acc.name}</h3>
                        <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-gray-100 text-gray-600">
                          {acc.accountType === "service" ? "服务号" : "订阅号"}
                        </span>
                      </div>
                      <p className="text-xs text-gray-400 font-mono mt-0.5">{acc.appid}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(acc)}
                      className="text-gray-400 hover:text-emerald-600 p-1.5 rounded-lg hover:bg-emerald-50 transition-colors"
                      title="修改公众号名称与配置"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === acc.id}
                      onClick={() => handleDelete(acc.id, acc.name)}
                      className="text-gray-400 hover:text-red-500 p-1.5 rounded-lg hover:bg-red-50 transition-colors disabled:opacity-40"
                      title="移除公众号"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 text-xs text-gray-500 mb-6 bg-gray-50 p-3 rounded-lg font-mono">
                  <div className="flex justify-between">
                    <span className="text-gray-400">原始 ID:</span>
                    <span>{acc.originalId || "未填写"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">授权模式:</span>
                    <span className="text-gray-700">
                      {acc.authType === "direct" ? "开发者凭据 (AppSecret)" : "第三方开放平台"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">密钥状态:</span>
                    <span
                      className={
                        acc.hasAppsecret ? "text-emerald-700 font-semibold" : "text-amber-600"
                      }
                    >
                      {acc.hasAppsecret ? "已安全配置 (已脱敏)" : "未配置"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">文章总数:</span>
                    <span className="text-gray-700 font-semibold">
                      {acc._count?.articles ?? 0} 篇
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  {isSelected ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-lg">
                      <CheckCircle2 className="w-4 h-4" /> 当前工作账号
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentAccount(acc);
                        toast.info(`已切换至公众号【${acc.name}】`);
                      }}
                      className="px-3.5 py-1.5 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50 transition-colors"
                    >
                      切换到此账号
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 微信白名单与配置提示 */}
      <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-6 text-xs text-amber-900 leading-relaxed">
        <h4 className="font-semibold text-sm mb-2 flex items-center gap-1.5 text-amber-800">
          <Shield className="w-4 h-4 text-amber-600" /> 微信公众平台开发者接口配置提示
        </h4>
        <ul className="list-disc pl-5 space-y-1 text-amber-800">
          <li>
            使用 <strong>开发者凭证模式 (AppID + AppSecret)</strong> 时，必须登录{" "}
            <a
              href="https://mp.weixin.qq.com"
              target="_blank"
              rel="noreferrer"
              className="text-amber-900 font-semibold underline inline-flex items-center gap-0.5"
            >
              微信公众平台 <ExternalLink className="w-3 h-3" />
            </a>{" "}
            - 设置与开发 - 基本配置中，将部署本系统的服务器
            <strong>出口 IP 添加到“IP 白名单”</strong>中，否则调用接口会报错 40164。
          </li>
          <li>
            后续支持一键升级至开放平台第三方扫码授权模式，届时无需在每个公众号后台配置 IP 白名单。
          </li>
        </ul>
      </div>

      {/* 弹窗：添加公众号 */}
      {modalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl relative">
            <h2 className="text-lg font-bold text-gray-900 mb-1">绑定新微信公众号</h2>
            <p className="text-xs text-gray-500 mb-5">填写公众号基本配置以开通接口推送能力</p>

            {errorMsg && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-600 text-xs rounded-lg">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleAddAccount} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  公众号名称 <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：科技早知道"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  开发者 AppID <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={appid}
                  onChange={(e) => setAppid(e.target.value.trim())}
                  placeholder="wx开头的18位字符"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  开发者 AppSecret <span className="text-red-500">*</span>
                </label>
                <input
                  type="password"
                  required
                  value={appsecret}
                  onChange={(e) => setAppsecret(e.target.value.trim())}
                  placeholder="32位开发者密钥"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">账号类型</label>
                  <select
                    value={accountType}
                    onChange={(e) => setAccountType(e.target.value)}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  >
                    <option value="service">服务号</option>
                    <option value="subscription">订阅号</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    原始 ID (选填)
                  </label>
                  <input
                    type="text"
                    value={originalId}
                    onChange={(e) => setOriginalId(e.target.value.trim())}
                    placeholder="gh_xxx"
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 border border-gray-200 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
                >
                  {saving ? "保存中..." : "确认添加"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 弹窗：编辑/修改公众号信息 */}
      {editModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl relative">
            <h2 className="text-lg font-bold text-gray-900 mb-1">修改公众号配置</h2>
            <p className="text-xs text-gray-500 mb-5">可修改公众号显示名称、账号类型及密钥等配置</p>

            {editError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-600 text-xs rounded-lg">
                {editError}
              </div>
            )}

            <form onSubmit={handleUpdateAccount} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  公众号名称 <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="例如：科技早知道"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  开发者 AppID (不可修改)
                </label>
                <input
                  type="text"
                  disabled
                  value={editAppid}
                  className="w-full px-3 py-2 bg-gray-100 border border-gray-200 rounded-lg text-sm font-mono text-gray-500 cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  开发者 AppSecret (留空表示不修改)
                </label>
                <input
                  type="password"
                  value={editAppsecret}
                  onChange={(e) => setEditAppsecret(e.target.value.trim())}
                  placeholder="若无需重置密钥请留空"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">账号类型</label>
                  <select
                    value={editAccountType}
                    onChange={(e) => setEditAccountType(e.target.value)}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  >
                    <option value="service">服务号</option>
                    <option value="subscription">订阅号</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">原始 ID</label>
                  <input
                    type="text"
                    value={editOriginalId}
                    onChange={(e) => setEditOriginalId(e.target.value.trim())}
                    placeholder="gh_xxx"
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="px-4 py-2 border border-gray-200 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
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
