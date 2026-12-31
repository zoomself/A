import type { Metadata } from "next";
import { Inter } from "next/font/google";

import { ThemeBootScript } from "@/components/theme/ThemeBootScript";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { QuoteModalProvider } from "@/components/terminal/QuoteModalProvider";
import { SyncProvider } from "@/components/sync/SyncProvider";

import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["300", "400", "600", "700"],
});

export const metadata: Metadata = {
  title: "澄市 · 本地 A 股行情",
  description: "本地日线、分时与技术指标，打开就能看清一只股票。",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className={`${inter.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <ThemeBootScript />
      </head>
      <body className="min-h-dvh bg-canvas text-ink">
        <ThemeProvider>
          <QuoteModalProvider>
            <SyncProvider>{children}</SyncProvider>
          </QuoteModalProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
