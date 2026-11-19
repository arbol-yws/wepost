import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        wechat: {
          green: "#07c160",
          "green-hover": "#06ad56",
          dark: "#111827",
          card: "#ffffff",
          muted: "#6b7280",
          border: "#e5e7eb",
        },
      },
    },
  },
  plugins: [],
};
export default config;
