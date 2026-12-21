/**
 * 文件职责：Next.js 运行时与构建配置，开启 React 严格模式并声明受信任远端图片域名白名单。
 */

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "mmbiz.qpic.cn",
      },
      {
        protocol: "http",
        hostname: "mmbiz.qpic.cn",
      },
    ],
  },
};

export default nextConfig;
