import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { LocaleProvider } from "@/components/locale-provider";
import { pickLocale } from "@/lib/locale";
import { getRequestLocale } from "@/lib/locale.server";
import branding from "@/modules/ansim/branding.json";
import "./globals.css";

// Every page reads the visitor's locale cookie before rendering.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getRequestLocale();
  const brandName = pickLocale(locale, branding.ja, branding.ko);
  return {
    title: {
      default: brandName,
      template: `%s | ${brandName}`,
    },
    description: pickLocale(
      locale,
      "クリニックの広告や薬の写真をLINEで送り、公的情報を確認できます。",
      "LINE에 클리닉 광고나 약 사진을 보내 공식 정보를 확인하세요.",
    ),
    applicationName: brandName,
    robots: {
      index: false,
      follow: false,
    },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f7f6fc",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getRequestLocale();

  return (
    <html lang={locale}>
      <body>
        <LocaleProvider initialLocale={locale}>
          <a
            href="#main-content"
            className="fixed left-4 top-4 z-[100] -translate-y-24 rounded-xl bg-[var(--seoul-roof-tile)] px-5 py-3 text-sm font-black text-white transition focus:translate-y-0"
          >
            {pickLocale(locale, "本文へスキップ", "본문으로 건너뛰기")}
          </a>
          <div id="main-content" tabIndex={-1}>
            {children}
          </div>
        </LocaleProvider>
      </body>
    </html>
  );
}
