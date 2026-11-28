"use client";

import Script from "next/script";
import { useRef, useState } from "react";
import { cardColors } from "../../modules/ansim/cards";
import { closeDrugDetailClass, closeDrugDetailLabel, DrugDetailHeader } from "./detail-header";

type Liff = {
  init(options: { liffId: string }): Promise<void>;
  isInClient(): boolean;
  closeWindow(): void;
};

function sdk() {
  return (window as Window & { liff?: Liff }).liff;
}

export function DrugDetailControls({ liffId, redirecting }: { liffId: string | null; redirecting: boolean }) {
  const initialized = useRef(false);
  const [failed, setFailed] = useState(false);

  function initialize() {
    if (!liffId || initialized.current) return;
    initialized.current = true;
    const app = sdk();
    if (app) void app.init({ liffId }).catch(() => setFailed(true));
    else setFailed(true);
  }

  function close() {
    const app = liffId ? sdk() : undefined;
    if (app?.isInClient()) {
      app.closeWindow();
    } else if (window.history.length > 1) {
      window.history.back();
    } else if (window.opener) {
      window.close();
    } else {
      window.location.replace("/");
    }
  }

  return (
    <>
      {liffId && <Script src="https://static.line-scdn.net/liff/edge/2/sdk.js" onReady={initialize} onError={() => setFailed(true)} />}
      <DrugDetailHeader close={<button type="button" className={closeDrugDetailClass} onClick={close}>{closeDrugDetailLabel}</button>} />
      {redirecting && <p role="status" className="whitespace-pre-line px-4 py-3 text-sm" style={{ color: cardColors.muted }}>
        {failed ? "詳しい情報を開けませんでした。\n자세한 정보를 열지 못했어요." : "読み込み中…\n불러오는 중…"}
      </p>}
    </>
  );
}
