/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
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
