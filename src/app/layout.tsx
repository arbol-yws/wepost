import "./globals.css";
import type { Metadata } from "next";
import { AccountProvider } from "@/context/AccountContext";
import { AppShell } from "@/components/AppShell";

export const metadata: Metadata = {
  title: "WePost - 微信公众号自动发布管理系统",
  description: "支持公众号多账号授权、草稿浏览、富文本排版、正文图片转链与自动推送到草稿箱",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body className="bg-slate-50 min-h-screen">
        <AccountProvider>
          <AppShell>{children}</AppShell>
        </AccountProvider>
      </body>
    </html>
  );
}
