/**
 * 文件职责：提供全局轻量 Toast 提示栈与统一确认弹窗（Confirm Modal）上下文，
 * 全面替代全站原生浏览器 alert() / confirm() 弹窗，提升交互一致性与无阻塞体验。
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
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from "lucide-react";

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
  /** 确认按钮文案（默认“确定”） */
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
    /** 显示成功提示 */
    success: (message: string) => void;
    /** 显示错误提示 */
    error: (message: string) => void;
    /** 显示警告提示 */
    warning: (message: string) => void;
    /** 显示普通信息提示 */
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

  /**
   * 移除指定 ID 的 Toast。
   * @param id 目标 Toast ID
   */
  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  /**
   * 推入一条新的 Toast 并在一定时间后自动关闭。
   * @param type 消息类型
   * @param message 消息内容
   */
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

  /**
   * 弹出统一确认对话框并等待用户选择。
   * @param options 确认框配置项
   * @returns 用户点击确认返回 true，取消或关闭返回 false
   */
  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      if (confirmResolverRef.current) {
        confirmResolverRef.current(false);
      }
      confirmResolverRef.current = resolve;
      setConfirmState(options);
    });
  }, []);

  /**
   * 关闭确认弹窗并返回布尔结果。
   * @param accepted 是否确认执行
   */
  const closeConfirm = useCallback((accepted: boolean) => {
    setConfirmState(null);
    const resolver = confirmResolverRef.current;
    confirmResolverRef.current = null;
    if (resolver) {
      resolver(accepted);
    }
  }, []);

  // 支持按 Escape 键快速取消确认框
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

      {/* 右上角 Toast 浮层列表 */}
      <div
        aria-live="polite"
        className="fixed top-4 right-4 z-[60] flex flex-col gap-2.5 max-w-md w-[calc(100vw-2rem)] sm:w-auto pointer-events-none"
      >
        {toasts.map((item) => {
          const styleMap: Record<ToastType, string> = {
            success: "bg-emerald-50 border-emerald-200 text-emerald-900",
            error: "bg-red-50 border-red-200 text-red-900",
            warning: "bg-amber-50 border-amber-200 text-amber-900",
            info: "bg-slate-50 border-slate-200 text-slate-900",
          };
          const Icon =
            item.type === "success"
              ? CheckCircle2
              : item.type === "error"
              ? XCircle
              : item.type === "warning"
              ? AlertTriangle
              : Info;
          const iconColor =
            item.type === "success"
              ? "text-emerald-600"
              : item.type === "error"
              ? "text-red-600"
              : item.type === "warning"
              ? "text-amber-600"
              : "text-slate-600";

          return (
            <div
              key={item.id}
              className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-xs leading-relaxed ${styleMap[item.type]}`}
            >
              <Icon className={`w-4 h-4 flex-shrink-0 mt-0.5 ${iconColor}`} />
              <span className="flex-1 break-words">{item.message}</span>
              <button
                type="button"
                onClick={() => removeToast(item.id)}
                className="text-gray-400 hover:text-gray-700 p-0.5 rounded transition-colors"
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
          className="fixed inset-0 z-[70] bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => closeConfirm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-gray-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 mb-4">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                  confirmState.danger
                    ? "bg-red-50 text-red-600"
                    : "bg-emerald-50 text-emerald-600"
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  {confirmState.title || "确认操作"}
                </h3>
                <p className="text-xs text-gray-600 mt-1 leading-relaxed whitespace-pre-line">
                  {confirmState.message}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100">
              <button
                type="button"
                onClick={() => closeConfirm(false)}
                className="px-4 py-2 border border-gray-200 rounded-xl text-xs font-medium text-gray-600 hover:bg-gray-50 transition-colors"
              >
                {confirmState.cancelText || "取消"}
              </button>
              <button
                type="button"
                onClick={() => closeConfirm(true)}
                className={`px-4 py-2 rounded-xl text-xs font-medium text-white transition-colors ${
                  confirmState.danger
                    ? "bg-red-600 hover:bg-red-700"
                    : "bg-emerald-600 hover:bg-emerald-700"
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
