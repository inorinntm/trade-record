import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { AuthBoundary } from "../components/auth-boundary";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const metadataBase = new URL(`${protocol}://${host}`);
  const description = "把交易、持仓与公司研究信息流组合成可追溯、可复盘的投资决策工作台。";

  return {
    metadataBase,
    title: { default: "Trade Record · 交易与研究工作台", template: "%s · Trade Record" },
    description,
    manifest: "/manifest.webmanifest",
    icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
    openGraph: {
      type: "website",
      siteName: "Trade Record",
      locale: "zh_CN",
      title: "Trade Record · Trading Journal & Equity Research",
      description,
      images: [{
        url: "/trade-record-social.png",
        width: 1733,
        height: 909,
        alt: "Trade Record trading journal and equity research workspace",
      }],
    },
    twitter: {
      card: "summary_large_image",
      title: "Trade Record · Trading Journal & Equity Research",
      description,
      images: ["/trade-record-social.png"],
    },
  };
}

export const viewport: Viewport = {
  themeColor: "#0b1020",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body><AuthBoundary>{children}</AuthBoundary></body>
    </html>
  );
}
