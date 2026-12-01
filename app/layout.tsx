import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("http://localhost:3000"),
  title: "Trade Review Studio · 转债日内交易复盘终端",
  description:
    "在浏览器本地解析 account_trade.csv，重建多空交易闭环、跨日收益和单券执行轨迹。",
  openGraph: {
    title: "Trade Review Studio · 转债日内交易复盘终端",
    description: "本地解析成交记录，复原多空闭环、跨日收益与单券执行轨迹。",
  },
  twitter: {
    card: "summary_large_image",
    title: "Trade Review Studio",
    description: "转债日内交易复盘终端",
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
