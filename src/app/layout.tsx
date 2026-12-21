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
  title: "WePost - 微信公众号自动发布管理系统",
  description: "支持公众号多账号授权、草稿浏览、富文本排版、正文图片转链与自动推送到草稿箱",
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
      <body className="bg-slate-50 min-h-screen">
        <FeedbackProvider>
          <AccountProvider>
            <AppShell>{children}</AppShell>
          </AccountProvider>
        </FeedbackProvider>
      </body>
    </html>
  );
}
