"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useLocale } from "@/components/locale-provider";
import { pickLocale } from "@/lib/locale";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { locale } = useLocale();
  useEffect(() => {
    console.error("LINE agent page error", error.digest ?? "no-digest");
  }, [error]);

  return (
    <main className="grid min-h-dvh place-items-center px-5 py-16">
      <section className="seoul-surface w-full max-w-lg rounded-2xl p-6 sm:p-8">
        <h1 className="text-2xl font-black">{pickLocale(locale, "画面を表示できませんでした", "화면을 표시할 수 없습니다")}</h1>
        <p className="mt-3 leading-7 text-slate-600">{pickLocale(locale, "もう一度お試しください。", "다시 시도해 주세요.")}</p>
        <div className="mt-7 grid gap-3">
          <button type="button" onClick={reset} className="seoul-button-primary min-h-12 rounded-lg px-6 text-sm font-bold">{pickLocale(locale, "もう一度試す", "다시 시도하기")}</button>
          <Link href="/" className="flex min-h-11 items-center justify-center text-sm font-black text-slate-600">{pickLocale(locale, "トップに戻る", "첫 화면으로 돌아가기")}</Link>
        </div>
      </section>
    </main>
  );
}
