/**
 * 文件职责：新建图文撰写页面（/compose），复用共享 ComposeEditor 组件。
 */
"use client";

import React from "react";
import { ComposeEditor } from "@/components/ComposeEditor";

/**
 * 新建文章草稿页面入口组件。
 * @returns ComposeEditor JSX
 */
export default function ComposePage() {
  return <ComposeEditor />;
}
