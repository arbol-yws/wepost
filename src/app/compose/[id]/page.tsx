/**
 * 文件职责：草稿编辑页面（/compose/[id]），根据动态路由参数加载已有草稿进入编辑与推送模式。
 */
"use client";

import React from "react";
import { ComposeEditor } from "@/components/ComposeEditor";

/**
 * 已有草稿编辑页面入口组件。
 * @param props 动态路由参数（包含文章 ID）
 * @returns 带 articleId 的 ComposeEditor JSX
 */
export default function EditComposePage({
  params,
}: {
  params: { id: string };
}) {
  return <ComposeEditor articleId={params.id} />;
}
