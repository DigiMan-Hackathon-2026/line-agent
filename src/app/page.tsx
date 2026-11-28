import { pickLocale } from "@/lib/locale";
import { getRequestLocale } from "@/lib/locale.server";
import branding from "@/modules/ansim/branding.json";

export default async function Home() {
  const locale = await getRequestLocale();
  return (
    <main className="mx-auto grid min-h-dvh max-w-lg content-center gap-3 px-6">
      <h1 className="text-3xl font-bold">{pickLocale(locale, branding.ja, branding.ko)}</h1>
      <p className="leading-relaxed">
        {pickLocale(
          locale,
          "LINEでクリニックの広告や薬の箱の写真を送ると、公的情報と受付・薬局で使える質問が届きます。",
          "LINE에 클리닉 광고나 약 포장 사진을 보내면 공식 자료와 접수처·약국에서 보여줄 질문을 받을 수 있어요.",
        )}
      </p>
    </main>
  );
}
