/**
 * 文件职责：Next.js 应用根布局，装配全局样式、FeedbackProvider（Toast/确认框）、
 * AccountProvider（多账号上下文）与响应式 AppShell 框架。
 */
import "./globals.css";
import type { Metadata } from "next";
import { AccountProvider } from "@/context/AccountContext";
import { AppShell } from "@/components/AppShell";
import { FeedbackProvider } from "@/components/FeedbackProvider";

/** 应用全局 SEO 元信息 */
export const metadata: Metadata = {
  title: "WePost — 微信公众号发布控制台与 MCP 服务",
  description:
    "开源自托管的微信公众号多账号发布平台与 Model Context Protocol (MCP) 服务，支持图文排版、图片转链、草稿推送与 API Key 管理。",
};

/**
 * 应用根布局组件。
 * @param props 页面子节点属性
 * @returns 根 HTML 文档结构
 */
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body className="bg-[#f7f7f5] text-zinc-900 min-h-screen selection:bg-emerald-100 selection:text-emerald-900">
        <FeedbackProvider>
          <AccountProvider>
            <AppShell>{children}</AppShell>
          </AccountProvider>
        </FeedbackProvider>
      </body>
    </html>
  );
}
