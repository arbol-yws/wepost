/**
 * 文件职责：提供全局轻量 Toast 提示栈与统一确认弹窗（Confirm Modal）上下文，
 * 全面替代全站原生浏览器 alert() / confirm() 弹窗，保持精致高对比度的反馈体验。
 */
"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";

/** Toast 提示严重级别枚举 */
export type ToastType = "success" | "error" | "warning" | "info";

/**
 * 单条 Toast 消息数据结构。
 */
interface ToastItem {
  /** 唯一标识 */
  id: number;
  /** 消息级别 */
  type: ToastType;
  /** 提示文案 */
  message: string;
}

/**
 * 确认弹窗配置参数。
 */
export interface ConfirmOptions {
  /** 弹窗标题 */
  title?: string;
  /** 弹窗正文说明 */
  message: string;
  /** 确认按钮文案（默认“确认”） */
  confirmText?: string;
  /** 取消按钮文案（默认“取消”） */
  cancelText?: string;
  /** 是否为高风险操作（确认按钮显示红色警示样式） */
  danger?: boolean;
}

/**
 * 全局交互反馈上下文对外暴露接口。
 */
interface FeedbackContextType {
  /** Toast 快捷提示工具集合 */
  toast: {
    success: (message: string) => void;
    error: (message: string) => void;
    warning: (message: string) => void;
    info: (message: string) => void;
  };
  /** 打开异步确认弹窗，用户点击确认返回 true，取消返回 false */
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const FeedbackContext = createContext<FeedbackContextType>({
  toast: {
    success: () => {},
    error: () => {},
    warning: () => {},
    info: () => {},
  },
  confirm: async () => false,
});

/**
 * 全局交互反馈 Provider 组件（Toast + Confirm Modal）。
 * @param props 包含子节点的属性
 * @returns Provider 与浮层 UI JSX
 */
export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmOptions | null>(null);
  const confirmResolverRef = useRef<((value: boolean) => void) | null>(null);
  const nextToastIdRef = useRef(1);

  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (type: ToastType, message: string) => {
      const id = nextToastIdRef.current++;
      setToasts((prev) => [...prev.slice(-4), { id, type, message }]);
      const duration = type === "error" ? 5500 : 3800;
      setTimeout(() => {
        removeToast(id);
      }, duration);
    },
    [removeToast]
  );

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      if (confirmResolverRef.current) {
        confirmResolverRef.current(false);
      }
      confirmResolverRef.current = resolve;
      setConfirmState(options);
    });
  }, []);

  const closeConfirm = useCallback((accepted: boolean) => {
    setConfirmState(null);
    const resolver = confirmResolverRef.current;
    confirmResolverRef.current = null;
    if (resolver) {
      resolver(accepted);
    }
  }, []);

  useEffect(() => {
    if (!confirmState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeConfirm(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmState, closeConfirm]);

  const toast = {
    success: (message: string) => pushToast("success", message),
    error: (message: string) => pushToast("error", message),
    warning: (message: string) => pushToast("warning", message),
    info: (message: string) => pushToast("info", message),
  };

  return (
    <FeedbackContext.Provider value={{ toast, confirm }}>
      {children}

      {/* 右上角高对比度 Toast 浮层栈 */}
      <div
        aria-live="polite"
        className="fixed top-4 right-4 z-[60] flex flex-col gap-2.5 max-w-md w-[calc(100vw-2rem)] sm:w-auto pointer-events-none"
      >
        {toasts.map((item) => {
          const styleMap: Record<ToastType, string> = {
            success: "bg-white border-emerald-200/90 text-zinc-900",
            error: "bg-white border-rose-200/90 text-zinc-900",
            warning: "bg-white border-amber-200/90 text-zinc-900",
            info: "bg-white border-zinc-200/90 text-zinc-900",
          };
          const badgeBgMap: Record<ToastType, string> = {
            success: "bg-emerald-50 text-emerald-700",
            error: "bg-rose-50 text-rose-700",
            warning: "bg-amber-50 text-amber-700",
            info: "bg-zinc-100 text-zinc-700",
          };
          const Icon =
            item.type === "success"
              ? CheckCircle2
              : item.type === "error"
              ? XCircle
              : item.type === "warning"
              ? AlertTriangle
              : Info;

          return (
            <div
              key={item.id}
              className={`pointer-events-auto flex items-start gap-3 px-3.5 py-3 rounded-xl border shadow-lg shadow-zinc-900/10 text-xs leading-relaxed ${styleMap[item.type]}`}
            >
              <span
                className={`w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0 ${badgeBgMap[item.type]}`}
              >
                <Icon className="w-3.5 h-3.5" />
              </span>
              <span className="flex-1 break-words pt-0.5 text-zinc-800">{item.message}</span>
              <button
                type="button"
                onClick={() => removeToast(item.id)}
                className="text-zinc-400 hover:text-zinc-700 p-0.5 rounded-md transition-colors"
                aria-label="关闭提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* 全局统一确认弹窗 */}
      {confirmState && (
        <div
          className="fixed inset-0 z-[70] bg-zinc-950/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => closeConfirm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl shadow-zinc-950/15 border border-zinc-200/80"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5 mb-5">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ring-1 ring-inset ${
                  confirmState.danger
                    ? "bg-rose-50 text-rose-700 ring-rose-600/15"
                    : "bg-emerald-50 text-emerald-700 ring-emerald-600/15"
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-zinc-900 tracking-tight">
                  {confirmState.title || "确认操作"}
                </h3>
                <p className="text-xs text-zinc-600 mt-1.5 leading-relaxed whitespace-pre-line">
                  {confirmState.message}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-zinc-100">
              <button
                type="button"
                onClick={() => closeConfirm(false)}
                className="px-4 py-2 border border-zinc-200 bg-white rounded-xl text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
              >
                {confirmState.cancelText || "取消"}
              </button>
              <button
                type="button"
                onClick={() => closeConfirm(true)}
                className={`px-4 py-2 rounded-xl text-xs font-medium text-white transition-colors shadow-sm ${
                  confirmState.danger
                    ? "bg-rose-600 hover:bg-rose-700"
                    : "bg-emerald-700 hover:bg-emerald-800"
                }`}
              >
                {confirmState.confirmText || "确认"}
              </button>
            </div>
          </div>
        </div>
      )}
    </FeedbackContext.Provider>
  );
}

/**
 * 读取全局 Toast 与 Confirm 弹窗工具的 Hook。
 * @returns FeedbackContextType 实例
 */
export function useFeedback() {
  return useContext(FeedbackContext);
}
