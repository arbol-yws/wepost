/**
 * 文件职责：共享分页控制条组件，供草稿箱（/）与已发布文章（/published）页面复用。
 */
"use client";

import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

/**
 * 分页控制条组件属性定义。
 */
export interface PaginationProps {
  /** 当前页码（从 1 开始） */
  page: number;
  /** 总页数 */
  totalPages: number;
  /** 记录总条数 */
  total: number;
  /** 每页展示条数 */
  pageSize: number;
  /** 是否处于数据加载中（加载期间禁用翻页按钮） */
  loading?: boolean;
  /** 数量单位展示文案（例如“篇草稿”或“篇已发布文章”） */
  unitLabel?: string;
  /** 页码变更回调 */
  onPageChange: (nextPage: number) => void;
}

/**
 * 渲染通用分页导航栏，支持上一页/下一页与省略号页码跳转。
 * @param props 分页组件属性
 * @returns 分页条 JSX（当 total <= 0 时返回 null）
 */
export function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  loading = false,
  unitLabel = "篇文章",
  onPageChange,
}: PaginationProps) {
  if (total <= 0) {
    return null;
  }

  const safeTotalPages = Math.max(1, totalPages);

  return (
    <div className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-4 p-4 bg-white border border-gray-200 rounded-2xl shadow-sm">
      <span className="text-xs text-gray-500">
        第 <span className="font-semibold text-gray-800">{page}</span> /{" "}
        <span className="font-semibold text-gray-800">{safeTotalPages}</span> 页 (共{" "}
        <span className="font-semibold text-gray-800">{total}</span> {unitLabel}，每页{" "}
        {pageSize} 篇)
      </span>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1 || loading}
          className="inline-flex items-center gap-1 px-3 py-1.5 border border-gray-200 rounded-xl text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" /> 上一页
        </button>

        <div className="flex items-center gap-1 px-1">
          {Array.from({ length: safeTotalPages }).map((_, idx) => {
            const pNum = idx + 1;
            if (pNum === 1 || pNum === safeTotalPages || Math.abs(pNum - page) <= 1) {
              return (
                <button
                  key={pNum}
                  type="button"
                  disabled={loading}
                  onClick={() => onPageChange(pNum)}
                  className={`w-7 h-7 rounded-lg text-xs font-medium transition-colors ${
                    page === pNum
                      ? "bg-emerald-600 text-white"
                      : "text-gray-600 hover:bg-gray-100"
                  }`}
                >
                  {pNum}
                </button>
              );
            }
            if (pNum === page - 2 || pNum === page + 2) {
              return (
                <span key={pNum} className="text-xs text-gray-400 px-0.5">
                  ...
                </span>
              );
            }
            return null;
          })}
        </div>

        <button
          type="button"
          onClick={() => onPageChange(Math.min(safeTotalPages, page + 1))}
          disabled={page >= safeTotalPages || loading}
          className="inline-flex items-center gap-1 px-3 py-1.5 border border-gray-200 rounded-xl text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          下一页 <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
