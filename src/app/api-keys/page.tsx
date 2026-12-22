/**
 * 文件职责：API Key 管理页面（/api-keys），原生融入 Editorial + Modern SaaS 视觉体系。
 * 支持列表展示（名称、脱敏前缀、状态徽章、最近使用/过期/创建时间）、新建弹窗与仅此一次明文展示、
 * 启停切换、重命名与过期时间调整、二次确认吊销删除，以及可折叠的 MCP / HTTP API 接入示例卡片。
 */
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  KeyRound,
  Plus,
  Copy,
  Check,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  Pencil,
  Power,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  AlertCircle,
  Clock,
  Terminal,
  Info,
  X,
} from "lucide-react";
import { useFeedback } from "@/components/FeedbackProvider";

/** API Key 列表安全脱敏记录结构 */
interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  isActive: boolean;
  isExpired: boolean;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 创建成功后返回的含一次性明文 key 结构 */
interface CreatedApiKeyReveal extends ApiKeyItem {
  key: string;
}

/** 快捷过期预设 */
type ExpiryPreset = "never" | "30d" | "90d" | "365d" | "custom";

/**
 * 格式化 ISO 时间为简洁可读的本地日期时间（配合 tabular-nums）。
 */
function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/**
 * 将 Date 转为 <input type="datetime-local"> 所需的本地格式字符串。
 */
function toLocalDatetimeInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

/**
 * 根据快捷过期预设计算目标 ISO 时间字符串（或 null 表示永不过期）。
 */
function resolvePresetExpiresAt(preset: ExpiryPreset, customValue: string): string | null {
  if (preset === "never") return null;
  if (preset === "custom") {
    if (!customValue.trim()) return null;
    const parsed = new Date(customValue);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const days = preset === "30d" ? 30 : preset === "90d" ? 90 : 365;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export default function ApiKeysPage() {
  const { toast, confirm } = useFeedback();

  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [hasLegacyEnvKey, setHasLegacyEnvKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // 新建弹窗状态
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>("never");
  const [customExpiry, setCustomExpiry] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  // 一次性明文展示弹窗
  const [revealedKey, setRevealedKey] = useState<CreatedApiKeyReveal | null>(null);
  const [copiedReveal, setCopiedReveal] = useState(false);

  // 编辑弹窗状态（重命名 & 修改过期时间）
  const [editTarget, setEditTarget] = useState<ApiKeyItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editNoExpiry, setEditNoExpiry] = useState(true);
  const [editExpiryInput, setEditExpiryInput] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");

  // 接入指南折叠卡片
  const [guideOpen, setGuideOpen] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState<string | null>(null);

  const fetchApiKeys = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const res = await fetch("/api/api-keys", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setFetchError(data.message || `加载 API Key 列表失败 (HTTP ${res.status})`);
        return;
      }
      setKeys(Array.isArray(data.data) ? data.data : []);
      setHasLegacyEnvKey(Boolean(data.meta?.hasLegacyEnvKey));
    } catch (e: any) {
      setFetchError(`网络异常，无法加载 API Key 列表：${e?.message || "请稍后重试"}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchApiKeys();
  }, [fetchApiKeys]);

  const stats = useMemo(() => {
    const total = keys.length;
    const active = keys.filter((k) => k.isActive && !k.isExpired).length;
    const inactiveOrExpired = total - active;
    return { total, active, inactiveOrExpired };
  }, [keys]);

  const resetCreateForm = () => {
    setNewName("");
    setExpiryPreset("never");
    setCustomExpiry("");
    setCreateError("");
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setCreateError("请输入 API Key 用途名称");
      return;
    }

    let expiresAt: string | null = null;
    if (expiryPreset === "custom") {
      if (!customExpiry.trim()) {
        setCreateError("请选择自定义过期时间，或切换为永不过期");
        return;
      }
      expiresAt = resolvePresetExpiresAt("custom", customExpiry);
      if (!expiresAt) {
        setCreateError("自定义过期时间格式无效");
        return;
      }
    } else {
      expiresAt = resolvePresetExpiresAt(expiryPreset, "");
    }

    setCreating(true);
    setCreateError("");
    try {
      const res = await fetch("/api/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          expiresAt,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.data) {
        setCreateError(data.message || `创建失败 (HTTP ${res.status})`);
        return;
      }

      setCreateOpen(false);
      resetCreateForm();
      setCopiedReveal(false);
      setRevealedKey(data.data);
      toast.success("API Key 已创建，请立即复制保存");
      await fetchApiKeys();
    } catch (err: any) {
      setCreateError(`请求失败：${err?.message || "网络异常"}`);
    } finally {
      setCreating(false);
    }
  };

  const handleCopyPlaintext = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedReveal(true);
      toast.success("已复制完整 API Key 到剪贴板");
      setTimeout(() => setCopiedReveal(false), 2500);
    } catch {
      toast.warning("浏览器未能自动写入剪贴板，请手动选中复制");
    }
  };

  const handleCopySnippet = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSnippet(id);
      toast.success("示例配置已复制到剪贴板");
      setTimeout(() => setCopiedSnippet(null), 2000);
    } catch {
      toast.warning("复制失败，请手动选中复制");
    }
  };

  const handleToggleActive = async (item: ApiKeyItem) => {
    const nextActive = !item.isActive;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/api-keys/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: nextActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(data.message || `状态切换失败 (HTTP ${res.status})`);
        return;
      }
      toast.success(nextActive ? `已启用「${item.name}」` : `已停用「${item.name}」`);
      await fetchApiKeys();
    } catch (err: any) {
      toast.error(`请求失败：${err?.message || "网络异常"}`);
    } finally {
      setBusyId(null);
    }
  };

  const openEditModal = (item: ApiKeyItem) => {
    setEditTarget(item);
    setEditName(item.name);
    setEditNoExpiry(!item.expiresAt);
    setEditExpiryInput(toLocalDatetimeInput(item.expiresAt));
    setEditError("");
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    const trimmed = editName.trim();
    if (!trimmed) {
      setEditError("API Key 名称不能为空");
      return;
    }

    let nextExpiresAt: string | null = null;
    if (!editNoExpiry) {
      if (!editExpiryInput.trim()) {
        setEditError("请选择具体的过期时间，或勾选永不过期");
        return;
      }
      const parsed = new Date(editExpiryInput);
      if (Number.isNaN(parsed.getTime())) {
        setEditError("过期时间格式无效");
        return;
      }
      nextExpiresAt = parsed.toISOString();
    }

    setEditSaving(true);
    setEditError("");
    try {
      const res = await fetch(`/api/api-keys/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          expiresAt: nextExpiresAt,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setEditError(data.message || `保存失败 (HTTP ${res.status})`);
        return;
      }
      toast.success("API Key 配置已更新");
      setEditTarget(null);
      await fetchApiKeys();
    } catch (err: any) {
      setEditError(`请求失败：${err?.message || "网络异常"}`);
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async (item: ApiKeyItem) => {
    const confirmed = await confirm({
      title: "永久吊销并删除 API Key",
      message: `确定永久删除「${item.name}」（${item.keyPrefix}••••）吗？\n删除后使用该密钥的 MCP 客户端或脚本将立即失去访问权限，且无法恢复。`,
      confirmText: "确认吊销删除",
      danger: true,
    });
    if (!confirmed) return;

    setBusyId(item.id);
    try {
      const res = await fetch(`/api/api-keys/${item.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(data.message || `删除失败 (HTTP ${res.status})`);
        return;
      }
      toast.success(`已永久吊销「${item.name}」`);
      await fetchApiKeys();
    } catch (err: any) {
      toast.error(`请求失败：${err?.message || "网络异常"}`);
    } finally {
      setBusyId(null);
    }
  };

  const renderStatusBadge = (item: ApiKeyItem) => {
    if (item.isExpired) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-600/20">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
          已过期
        </span>
      );
    }
    if (!item.isActive) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-zinc-100 text-zinc-700 ring-1 ring-inset ring-zinc-500/20">
          <span className="w-1.5 h-1.5 rounded-full bg-zinc-400" />
          已停用
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-600/20">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
        启用中
      </span>
    );
  };

  const mcpSnippet = `{
  "mcpServers": {
    "wepost": {
      "type": "streamable-http",
      "url": "https://your-domain.com/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_API_KEY>"
      }
    }
  }
}`;

  const curlSnippet = `# 使用 Authorization Bearer 请求头
curl -H "Authorization: Bearer <YOUR_API_KEY>" \\
  https://your-domain.com/api/accounts

# 或使用 X-API-Key 请求头
curl -H "X-API-Key: <YOUR_API_KEY>" \\
  https://your-domain.com/api/accounts`;

  return (
    <div className="max-w-5xl mx-auto">
      {/* 页头 */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-6 border-b border-zinc-200/80 mb-7">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">
              API Key 管理
            </h1>
            {hasLegacyEnvKey && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-600/20">
                <Info className="w-3 h-3" />
                环境变量 MCP_API_KEY 兼容已开启
              </span>
            )}
          </div>
          <p className="text-[13px] text-zinc-500 mt-1.5 leading-relaxed">
            为 Claude Desktop、Cursor 或自动化脚本签发独立访问密钥，支持按用途隔离、随时启停与立即吊销。
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            resetCreateForm();
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-medium transition-colors shadow-sm self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          新建 API Key
        </button>
      </div>

      {/* 概览指标条 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="editorial-card rounded-2xl px-5 py-4">
          <div className="text-xs font-medium text-zinc-500">已签发密钥总数</div>
          <div className="mt-1.5 text-2xl font-semibold text-zinc-900 tabular-nums tracking-tight">
            {stats.total}
          </div>
        </div>
        <div className="editorial-card rounded-2xl px-5 py-4">
          <div className="text-xs font-medium text-zinc-500 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
            当前有效启用
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-emerald-800 tabular-nums tracking-tight">
            {stats.active}
          </div>
        </div>
        <div className="editorial-card rounded-2xl px-5 py-4">
          <div className="text-xs font-medium text-zinc-500 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-400" />
            已停用 / 已过期
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-zinc-700 tabular-nums tracking-tight">
            {stats.inactiveOrExpired}
          </div>
        </div>
      </div>

      {/* 列表内容 */}
      {loading ? (
        <div className="editorial-card rounded-2xl p-16 text-center text-sm text-zinc-400">
          正在加载 API Key 列表...
        </div>
      ) : fetchError ? (
        <div className="editorial-card rounded-2xl border-rose-200/80 p-12 text-center mb-6">
          <div className="w-11 h-11 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center mx-auto mb-3 ring-1 ring-inset ring-rose-600/15">
            <AlertCircle className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-zinc-900 mb-1">加载 API Key 列表失败</h3>
          <p className="text-xs text-rose-700 mb-5 max-w-md mx-auto">{fetchError}</p>
          <button
            type="button"
            onClick={() => void fetchApiKeys()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重新加载
          </button>
        </div>
      ) : keys.length === 0 ? (
        <div className="editorial-card rounded-2xl border-dashed border-zinc-300/90 p-14 text-center mb-6">
          <div className="w-12 h-12 rounded-2xl bg-zinc-100 text-zinc-500 flex items-center justify-center mx-auto mb-3.5">
            <KeyRound className="w-5 h-5" />
          </div>
          <h3 className="text-base font-semibold text-zinc-900 mb-1.5">尚未创建任何 API Key</h3>
          <p className="text-xs text-zinc-500 mb-6 max-w-md mx-auto leading-relaxed">
            创建第一把 API Key 后，即可在 Claude Desktop、Cursor 或外部自动化脚本中通过
            <code className="mx-1 px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-mono text-[11px]">
              Authorization: Bearer
            </code>
            安全接入 WePost MCP 与开放接口。
          </p>
          <button
            type="button"
            onClick={() => {
              resetCreateForm();
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white rounded-xl text-xs font-medium hover:bg-emerald-800 transition-colors shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" /> 创建第一把 API Key
          </button>
        </div>
      ) : (
        <div className="editorial-card rounded-2xl overflow-hidden mb-6">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-100 bg-[#fafaf8] text-[11.5px] font-medium text-zinc-500">
                  <th className="py-3 px-5">名称与前缀</th>
                  <th className="py-3 px-4">状态</th>
                  <th className="py-3 px-4">最后使用</th>
                  <th className="py-3 px-4">过期时间</th>
                  <th className="py-3 px-4">创建时间</th>
                  <th className="py-3 px-5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 text-xs">
                {keys.map((item) => {
                  const isBusy = busyId === item.id;
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-[#fafaf8]/80 transition-colors group"
                    >
                      <td className="py-4 px-5">
                        <div className="font-semibold text-zinc-900 text-[13.5px] leading-snug">
                          {item.name}
                        </div>
                        <div className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-zinc-100/90 text-zinc-700 font-mono text-[11.5px] border border-zinc-200/70">
                          <span>{item.keyPrefix}</span>
                          <span className="text-zinc-400 tracking-widest">••••••••</span>
                        </div>
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap">
                        {renderStatusBadge(item)}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap text-zinc-600 tabular-nums">
                        {item.lastUsedAt ? (
                          formatDateTime(item.lastUsedAt)
                        ) : (
                          <span className="text-zinc-400">尚未使用</span>
                        )}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap tabular-nums">
                        {item.expiresAt ? (
                          <span
                            className={
                              item.isExpired
                                ? "text-rose-700 font-medium"
                                : "text-zinc-600"
                            }
                          >
                            {formatDateTime(item.expiresAt)}
                          </span>
                        ) : (
                          <span className="text-zinc-400">永不过期</span>
                        )}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap text-zinc-500 tabular-nums">
                        {formatDateTime(item.createdAt)}
                      </td>
                      <td className="py-4 px-5 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleActive(item)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium border transition-colors disabled:opacity-40 ${
                              item.isActive
                                ? "border-zinc-200 bg-white text-zinc-700 hover:bg-amber-50 hover:text-amber-800 hover:border-amber-200"
                                : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                            }`}
                            title={item.isActive ? "停用该密钥" : "重新启用该密钥"}
                          >
                            <Power className="w-3 h-3" />
                            {item.isActive ? "停用" : "启用"}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditModal(item)}
                            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors disabled:opacity-40"
                            title="重命名或调整过期时间"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-700 hover:bg-rose-50 transition-colors disabled:opacity-40"
                            title="永久吊销并删除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 可折叠的 MCP / HTTP API 接入示例卡片 */}
      <div className="editorial-card rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setGuideOpen((prev) => !prev)}
          className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-[#fafaf8] transition-colors"
        >
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-zinc-100 text-zinc-700 flex items-center justify-center flex-shrink-0">
              <Terminal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                MCP / HTTP API 接入示例
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                查看如何在 Claude Desktop、Cursor 或 HTTP 客户端中通过请求头传递 API Key
              </p>
            </div>
          </div>
          {guideOpen ? (
            <ChevronUp className="w-4 h-4 text-zinc-400 flex-shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-zinc-400 flex-shrink-0" />
          )}
        </button>

        {guideOpen && (
          <div className="px-5 pb-5 pt-2 border-t border-zinc-100 space-y-5">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-zinc-800">
                  1. MCP 客户端配置（Streamable HTTP 推荐）
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopySnippet("mcp", mcpSnippet)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-[11px] font-medium text-zinc-700 transition-colors"
                >
                  {copiedSnippet === "mcp" ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-700" /> 已复制
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" /> 复制 JSON
                    </>
                  )}
                </button>
              </div>
              <pre className="p-4 rounded-xl bg-zinc-900 text-zinc-100 font-mono text-xs overflow-x-auto leading-relaxed">
                <code>{mcpSnippet}</code>
              </pre>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-zinc-800">
                  2. HTTP API 请求头鉴权（支持 Authorization Bearer 与 X-API-Key）
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopySnippet("curl", curlSnippet)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-[11px] font-medium text-zinc-700 transition-colors"
                >
                  {copiedSnippet === "curl" ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-700" /> 已复制
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" /> 复制命令
                    </>
                  )}
                </button>
              </div>
              <pre className="p-4 rounded-xl bg-zinc-900 text-zinc-100 font-mono text-xs overflow-x-auto leading-relaxed">
                <code>{curlSnippet}</code>
              </pre>
            </div>

            <div className="p-3.5 rounded-xl bg-[#fafaf8] border border-zinc-200/80 text-xs text-zinc-600 flex items-start gap-2.5 leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-emerald-700 flex-shrink-0 mt-0.5" />
              <span>
                服务端仅存储 API Key 的 SHA-256 哈希摘要，绝不明文落库；同时 API Key
                仅用于业务接口与 MCP 调用，无法用于访问本页面的密钥管理接口。
              </span>
            </div>
          </div>
        )}
      </div>

      {/* 弹窗：新建 API Key */}
      {createOpen && (
        <div
          className="fixed inset-0 bg-zinc-950/40 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          onClick={() => !creating && setCreateOpen(false)}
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
                  新建 API Key
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  建议按客户端或场景单独命名，便于后续审计与定向吊销
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createError && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  用途名称 <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={64}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="例如：Claude Desktop、Cursor 工作站、定时发布脚本"
                  autoFocus
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm editorial-input"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  有效期设置
                </label>
                <div className="grid grid-cols-5 gap-1.5">
                  {(
                    [
                      { id: "never", label: "永不过期" },
                      { id: "30d", label: "30 天" },
                      { id: "90d", label: "90 天" },
                      { id: "365d", label: "1 年" },
                      { id: "custom", label: "自定义" },
                    ] as Array<{ id: ExpiryPreset; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setExpiryPreset(opt.id)}
                      className={`py-1.5 px-2 rounded-lg text-[11.5px] font-medium border transition-colors ${
                        expiryPreset === opt.id
                          ? "bg-emerald-50 text-emerald-800 border-emerald-600/30"
                          : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {expiryPreset === "custom" && (
                  <div className="mt-2.5">
                    <input
                      type="datetime-local"
                      value={customExpiry}
                      onChange={(e) => setCustomExpiry(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl text-xs editorial-input tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 border border-zinc-200 bg-white rounded-xl text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors disabled:opacity-50"
                >
                  {creating ? "生成中..." : "生成 API Key"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 弹窗：一次性完整明文 API Key 展示 */}
      {revealedKey && (
        <div className="fixed inset-0 bg-zinc-950/50 backdrop-blur-[2px] z-50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-zinc-200/80"
          >
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15 flex items-center justify-center flex-shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-zinc-900 tracking-tight">
                  API Key 已生成：{revealedKey.name}
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  请立即复制并妥善保管下方完整密钥。
                </p>
              </div>
            </div>

            <div className="mb-4 p-3.5 rounded-xl bg-amber-50 border border-amber-200/90 text-amber-900 text-xs flex items-start gap-2.5 leading-relaxed">
              <ShieldAlert className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
              <span>
                <strong>安全提示：</strong>
                出于安全原因，完整明文密钥<strong>仅在此弹窗展示一次</strong>。关闭后服务端不再保存也无法再次查看，如遗失请吊销并重新签发。
              </span>
            </div>

            <div className="mb-5">
              <label className="block text-[11.5px] font-medium text-zinc-500 mb-1.5">
                完整 API Key 明文
              </label>
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-zinc-950 text-emerald-300 border border-zinc-800">
                <code className="flex-1 font-mono text-xs break-all select-all px-1">
                  {revealedKey.key}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyPlaintext(revealedKey.key)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex-shrink-0 transition-colors"
                >
                  {copiedReveal ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> 已复制
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> 一键复制
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-zinc-100">
              <span className="text-[11.5px] text-zinc-400 flex items-center gap-1 tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                过期时间：{revealedKey.expiresAt ? formatDateTime(revealedKey.expiresAt) : "永不过期"}
              </span>
              <button
                type="button"
                onClick={() => setRevealedKey(null)}
                className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-xs font-medium transition-colors"
              >
                我已妥善保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 弹窗：重命名 / 调整过期时间 */}
      {editTarget && (
        <div
          className="fixed inset-0 bg-zinc-950/40 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          onClick={() => !editSaving && setEditTarget(null)}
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
                  编辑 API Key
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5 font-mono">
                  {editTarget.keyPrefix}••••••••
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                {editError}
              </div>
            )}

            <form onSubmit={handleUpdate} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  用途名称 <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={64}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm editorial-input"
                />
              </div>

              <div>
                <label className="flex items-center gap-2 text-xs font-medium text-zinc-700 cursor-pointer mb-2">
                  <input
                    type="checkbox"
                    checked={editNoExpiry}
                    onChange={(e) => setEditNoExpiry(e.target.checked)}
                    className="w-4 h-4 rounded border-zinc-300 text-emerald-700 focus:ring-emerald-600"
                  />
                  <span>永不过期</span>
                </label>
                {!editNoExpiry && (
                  <input
                    type="datetime-local"
                    value={editExpiryInput}
                    onChange={(e) => setEditExpiryInput(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl text-xs editorial-input tabular-nums"
                  />
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 border border-zinc-200 bg-white rounded-xl text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors disabled:opacity-50"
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
