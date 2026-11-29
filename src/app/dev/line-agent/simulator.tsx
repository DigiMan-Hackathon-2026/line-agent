"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { cardColors, DRUG_DETAIL_LABEL, DRUG_INFO_LABEL } from "../../../modules/ansim/cards";
import branding from "../../../modules/ansim/branding.json";
import { mentionsBot } from "../../../modules/line-agent/bot-address";
import ansimMenu from "../../../modules/ansim/menu.json";
import { closeDrugDetailClass, closeDrugDetailLabel, DrugDetailHeader } from "../../drug-info/detail-header";

type Action = { type: "postback"; label: string; data: string; displayText?: string } | { type: "uri"; label: string; uri: string } | { type: "message"; label: string; text: string } | { type: "camera" | "cameraRoll"; label: string };
type Node = {
  type: string; text?: string; action?: Action; contents?: Node[] | Node; header?: Node; hero?: Node; body?: Node; footer?: Node; url?: string;
  color?: string; weight?: string; size?: string; style?: string; layout?: string; flex?: number; align?: string; spacing?: string; margin?: string;
  backgroundColor?: string; cornerRadius?: string; borderWidth?: string; borderColor?: string; height?: string; width?: string;
  paddingAll?: string; paddingTop?: string; paddingBottom?: string; paddingStart?: string; paddingEnd?: string;
  wrap?: boolean;
};
type Message = { type: "text"; text: string; quickReply?: { items: { action: Action }[] } } | { type: "flex"; altText: string; contents: Node; quickReply?: { items: { action: Action }[] } };
type Entry = { at: string; to: string; via: "reply" | "push"; message: Message };
type Mine = { at: string; text: string; user: string };
type DrugDetail = { header: Node; body: Node; trigger: HTMLButtonElement };
type OpenDrugDetail = (detail: DrugDetail) => void;
type CallLog = { attemptId: string; shopJa: string; shopKo: string; transcript: { speaker: "ai" | "shop"; text: string }[]; outcome: string; at: string };

// The demo opening (a shared NAVER Map link) and the condition search it falls back to.
const examples = [
  { label: "例：お店のリンク", text: "このお店、今日2人で行ける？20時までに弘大のライブ会場に着きたい https://map.naver.com/p/entry/place/31737840" },
  { label: "例：条件で探す", text: "新村で2人、サムギョプサルが食べたいです。20時までに弘大のライブ会場に着きたいです。" },
];

const users = { alice: "Alice（依頼する人）", bob: "Bob（同じグループの人）" } as const;
type User = keyof typeof users;

function newSession(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function LineAgentSimulator({ calls, token, photoTitle, welcome }: { calls: string; token: string | null; photoTitle: string | null; welcome?: Message }) {
  const photos = photoTitle !== null;
  // One conversation per tab; ?s=… in the URL keeps it across reloads.
  const [session] = useState(() => {
    if (typeof window === "undefined") return "";
    const fromUrl = new URLSearchParams(window.location.search).get("s");
    if (fromUrl && /^[a-z0-9]{1,16}$/.test(fromUrl)) return fromUrl;
    return newSession();
  });

  useEffect(() => {
    // Keep the conversation across reloads (no state change, so no re-render).
    if (session && new URLSearchParams(window.location.search).get("s") !== session) {
      const query = new URLSearchParams(window.location.search);
      query.set("s", session);
      window.history.replaceState(window.history.state, "", `?${query.toString()}`);
    }
  }, [session]);
  const [user, setUser] = useState<User>("alice");
  const [group, setGroup] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [callLog, setCallLog] = useState<CallLog[]>([]);
  const [mine, setMine] = useState<Mine[]>([]);
  const [draft, setDraft] = useState(photos ? "" : examples[0].text);
  const [busy, setBusy] = useState(false);
  const [drugDetail, setDrugDetail] = useState<DrugDetail | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async () => {
    if (!session) return;
    const response = await fetch(`/api/v1/dev/line-agent?session=${session}&user=${user}&group=${group ? 1 : 0}`, { cache: "no-store", headers: token ? { "x-simulator-token": token } : {} });
    if (response.ok) {
      const body = await response.json();
      setEntries(body.messages);
      setCallLog(body.callLog ?? []);
    }
  }, [session, user, group, token]);

  useEffect(() => {
    // Fetch once per view change, then poll for pushed messages (call results).
    const first = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), 1500);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [entries.length, mine.length]);

  const picker = useRef<HTMLInputElement>(null);

  async function sendImage(file: File) {
    if (file.size > 5 * 1024 * 1024) return;
    const image = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
    await send({ image }, `［画像 · 이미지］${file.name}`);
  }

  async function send(payload: { text?: string; data?: string; image?: string }, shown: string | null) {
    setBusy(true);
    if (shown !== null) setMine((list) => [...list, { at: new Date().toISOString(), text: shown, user }]);
    const text = payload.text && group && !mentionsBot(payload.text) ? `${branding.ja} ${payload.text}` : payload.text;
    await fetch("/api/v1/dev/line-agent", { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-simulator-token": token } : {}) }, body: JSON.stringify({ session, user, group, ...payload, text }) });
    await refresh();
    setBusy(false);
  }

  function onAction(action: Action) {
    if (action.type === "uri") window.open(action.uri, "_blank", "noopener");
    else if (action.type === "message") void send({ text: action.text }, action.text);
    else if (action.type === "postback") void send(
      { data: action.data },
      action.displayText ?? (photos && /^(ansim-(?:drug|clinic):|ansim:photo:clinic:retake$)/u.test(action.data) ? null : `［${action.label}］`),
    );
    else picker.current?.click(); // camera / camera roll: the image picker stands in for LINE's
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    void send({ text: draft }, draft);
    setDraft("");
  }

  const timeline = [
    ...entries.map((entry) => ({ at: entry.at, kind: "bot" as const, entry })),
    ...mine.filter((item) => (group ? true : item.user === user)).map((item) => ({ at: item.at, kind: "me" as const, item })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const lastQuick = photos ? entries.at(-1)?.message.quickReply
    : entries.findLast((entry) => entry.message.quickReply)?.message.quickReply;

  return (
    <main className={`mx-auto flex max-w-md flex-col ${photos ? "h-dvh bg-[#E9EFE7]" : "min-h-screen bg-[#8cabd9]/30"}`}>
      <header className={`sticky top-0 z-10 space-y-2 p-3 text-white ${photos ? "bg-[#193b30]" : "bg-[#455f54]"}`}>
        <h1 className="text-base font-bold">{photoTitle ?? `LINE 秘書シミュレーター · ${branding.ja} · ${branding.ko}`}</h1>
        <p className="text-xs opacity-90">
          <a href="/dev/line-agent" className="underline">新しい会話 · 새 대화</a>
        </p>
        {!photos && <>
        <p className="text-xs opacity-90">電話: {calls === "simulator" ? "台本どおりのテスト店（実際には電話しません）" : calls === "twilio" || calls === "kat" ? "実際に発信（許可された番号のみ）" : "オフ"}</p>
        <div className="flex flex-wrap gap-2 text-xs">
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={group} onChange={(event) => setGroup(event.target.checked)} /> グループ · 그룹
          </label>
          {(Object.keys(users) as User[]).map((key) => (
            <button key={key} type="button" onClick={() => setUser(key)} className={`rounded px-2 py-1 ${user === key ? "bg-white text-[#455f54]" : "bg-white/20"}`}>
              {users[key]}
            </button>
          ))}
        </div>
        </>}
      </header>
      {callLog.length > 0 && <CallLogPanel calls={callLog} />}
      <section className={`flex-1 space-y-3 p-3 ${photos ? "min-h-0 overflow-y-auto" : ""}`} aria-live="polite">
        {photos && welcome && timeline.length === 0 && <BotMessage message={welcome} onAction={onAction} />}
        {timeline.map((item, index) =>
          item.kind === "me" ? (
            <div key={`me-${index}`} className="ml-auto max-w-[80%] rounded-2xl bg-[#c9f2a8] px-3 py-2 text-sm text-[#282439]">
              {group && <span className="block text-[10px] text-[#504e49]">{users[item.item.user as User]}</span>}
              {item.item.text}
            </div>
          ) : (
            <BotMessage key={`bot-${index}`} message={item.entry.message} onAction={onAction} openDrugDetail={photos ? setDrugDetail : undefined} />
          ),
        )}
        <div ref={bottom} />
      </section>
      {lastQuick && (
        <div className="flex gap-2 overflow-x-auto px-3 pb-2">
          {lastQuick.items.map(({ action }, index) => (
            <button key={index} type="button" disabled={busy} onClick={() => onAction(action)} className="shrink-0 rounded-full border border-[#455f54] bg-white px-3 py-1 text-xs text-[#455f54]">
              {action.label}
            </button>
          ))}
        </div>
      )}
      {!photos && <div className="flex gap-2 overflow-x-auto bg-white px-2 pt-2">
        {examples.map((example) => (
          <button key={example.label} type="button" onClick={() => setDraft(example.text)} className="shrink-0 rounded border border-[#a4a199] px-2 py-1 text-xs text-[#504e49]">
            {example.label}
          </button>
        ))}
      </div>}
      <div className={photos ? "shrink-0" : "sticky bottom-0"}>
      <form onSubmit={submit} className="flex gap-2 bg-white p-2">
        <label className="sr-only" htmlFor="draft">メッセージ · 메시지</label>
        <input id="draft" value={draft} onChange={(event) => setDraft(event.target.value)} className="min-w-0 flex-1 rounded border border-[#a4a199] px-2 py-2 text-sm" />
        <label className="flex cursor-pointer items-center rounded border border-[#a4a199] px-2 text-xs">
          {photos ? "画像 · 사진" : "画像"}
          <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(event) => { const file = event.target.files?.[0]; if (file) void sendImage(file); event.target.value = ""; }} />
        </label>
        <button type="submit" disabled={busy} className="rounded bg-[#193b30] px-3 text-sm text-white">{photos ? "送信 · 전송" : "送信"}</button>
      </form>
      {photos && <nav aria-label="メニュー · 메뉴" className="grid grid-cols-3 gap-px bg-[#D7E3DA] text-[#193b30]">
        {Object.values(ansimMenu).map((entry) => (
          <button key={entry.icon} type="button" disabled={busy} onClick={() => onAction({ type: "message", label: entry.label, text: entry.text })} className={`flex min-h-20 flex-col items-center justify-center gap-1 px-1 py-2 text-xs ${"span" in entry && entry.span === 2 ? "col-span-2" : ""} ${entry.icon === "camera" ? "bg-[#DEEDDC]" : entry.icon === "pill" ? "bg-[#F5EAD8]" : entry.icon === "phone" ? "bg-[#E3ECF5]" : entry.icon === "booking" ? "bg-[#193B30] text-white" : "bg-[#FFFEFB]"}`}>
            <span aria-hidden="true" className={`relative mb-1 grid h-5 w-5 place-items-center border-2 border-current ${entry.icon === "camera" ? "h-4 w-6 rounded" : entry.icon === "pill" ? "h-3.5 w-6 -rotate-45 rounded-full" : entry.icon === "booking" ? "rounded text-[10px]" : "rounded-full text-[10px]"}`}>
              {entry.icon === "camera" ? <span className="h-2 w-2 rounded-full border-2 border-current" /> : entry.icon === "pill" ? <span className="h-full w-px bg-current" /> : entry.icon === "phone" ? "☎" : entry.icon === "booking" ? "✓" : "?"}
            </span>
            <span lang="ja" className="font-bold">{entry.ja}</span>
            <span lang="ko">{entry.ko}</span>
          </button>
        ))}
      </nav>}
      </div>
      {drugDetail && <DrugDetailDialog detail={drugDetail} onAction={onAction} onClose={() => {
        drugDetail.trigger.focus({ preventScroll: true });
        setDrugDetail(null);
      }} />}
    </main>
  );
}

function BotMessage({ message, onAction, openDrugDetail }: { message: Message; onAction: (action: Action) => void; openDrugDetail?: OpenDrugDetail }) {
  if (message.type === "text") {
    return <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-white px-3 py-2 text-sm text-[#504e49]">{message.text}</div>;
  }
  const bubbles = message.contents.type === "carousel" ? (message.contents.contents as Node[]) : [message.contents];
  return (
    <div className={openDrugDetail ? "grid gap-2 pb-1" : "flex gap-2 overflow-x-auto pb-1"} aria-label={message.altText}>
      {bubbles.map((bubble, index) => <BotBubble key={index} bubble={bubble} onAction={onAction} openDrugDetail={openDrugDetail} />)}
    </div>
  );
}

function BotBubble({ bubble, onAction, openDrugDetail }: { bubble: Node; onAction: (action: Action) => void; openDrugDetail?: OpenDrugDetail }) {
  const { header, body } = bubble;
  if (openDrugDetail && header && body && Array.isArray(header.contents) && header.contents[0]?.text === DRUG_INFO_LABEL && Array.isArray(body.contents)) {
    const sourceLinks = body.contents.filter((node) => node.type === "button" && node.action?.type === "uri");
    return (
      <article className="w-[min(100%,22rem)] overflow-hidden rounded-2xl text-sm" style={{ backgroundColor: cardColors.paper }}>
        <div className="relative">
          <FlexNode node={header} onAction={onAction} />
          <span className="block px-4 pb-3 text-xs underline underline-offset-2" style={{ backgroundColor: header.backgroundColor, color: cardColors.muted }}>
            {DRUG_DETAIL_LABEL}
          </span>
          <button type="button" aria-haspopup="dialog" aria-label={`${header.contents[1]?.text ?? ""} ${DRUG_DETAIL_LABEL}`}
            className="absolute inset-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-3px]"
            onClick={(event) => openDrugDetail({ header, body, trigger: event.currentTarget })} />
        </div>
        <FlexNode node={{ ...body, contents: sourceLinks }} onAction={onAction} />
      </article>
    );
  }
  return (
    <div className={`${bubble.size === "giga" ? "w-[min(100%,22rem)]" : "w-64"} shrink-0 overflow-hidden rounded-2xl bg-white text-sm`}>
      {[bubble.header, bubble.hero, bubble.body, bubble.footer].map((part, i) =>
        part?.type === "image" && part.url ? (
          // eslint-disable-next-line @next/next/no-img-element -- mirrors LINE's remote hero image
          <img key={i} src={part.url} alt="" className="block aspect-[20/9] w-full object-cover" />
        ) :
        part ? (
          <div key={i} className={part.backgroundColor || part.paddingAll ? "" : "px-3 py-2"}>
            <FlexNode node={part} onAction={onAction} />
          </div>
        ) : null,
      )}
    </div>
  );
}

function DrugDetailDialog({ detail, onAction, onClose }: { detail: DrugDetail; onAction: (action: Action) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const modal = dialog.current;
    if (modal && !modal.open) modal.showModal();
    close.current?.focus({ preventScroll: true });
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="drug-detail-title" onClose={onClose}
      className="fixed inset-0 m-auto h-dvh max-h-none w-full max-w-md overflow-hidden border-0 p-0 backdrop:bg-black/30"
      style={{ backgroundColor: cardColors.paper, color: cardColors.forest }}>
      <div className="flex h-full flex-col">
        <DrugDetailHeader close={<button type="button" ref={close} className={closeDrugDetailClass}
          onClick={() => dialog.current?.close()}>{closeDrugDetailLabel}</button>} />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <FlexNode node={detail.header} onAction={onAction} />
          <FlexNode node={detail.body} onAction={onAction} />
        </div>
      </div>
    </dialog>
  );
}

const textSizes: Record<string, string> = { xxs: "10px", xs: "11px", sm: "13px", md: "15px", lg: "17px", xl: "19px", xxl: "22px", "3xl": "28px" };

/** Rough HTML stand-in for LINE Flex: enough to judge layout and colours in rehearsal. */
function FlexNode({ node, onAction }: { node: Node; onAction: (action: Action) => void }) {
  if (node.type === "text") {
    const action = node.action;
    const style: CSSProperties = {
      color: node.color ?? "#504e49", fontWeight: node.weight === "bold" ? 700 : 400,
      fontSize: textSizes[node.size ?? "md"], textAlign: node.align === "end" ? "right" : node.align === "center" ? "center" : "left",
      flex: node.flex, lineHeight: 1.45, whiteSpace: node.wrap ? "pre-wrap" : undefined, overflowWrap: "anywhere",
    };
    if (action?.type === "postback") return (
      <button type="button" className="w-full cursor-pointer underline underline-offset-2" style={style} onClick={() => onAction(action)}>
        {node.text}
      </button>
    );
    const spans = Array.isArray(node.contents) ? node.contents : null;
    return (
      <p style={style}>
        {spans ? spans.map((span, index) => <span key={index} style={{ color: span.color }}>{span.text}</span>) : node.text}
      </p>
    );
  }
  if (node.type === "button" && node.action) {
    const action = node.action;
    const className = `mt-1 block w-full rounded-lg px-2 py-2 text-center text-xs ${node.style === "primary" ? "bg-[#455f54] text-white" : node.style === "secondary" ? "bg-[#dfdfdd] text-[#504e49]" : "text-[#6789ca] underline"}`;
    const style = node.style === "primary" && node.color ? { backgroundColor: node.color }
      : node.style === "link" && node.color ? { color: node.color } : undefined;
    if (action.type === "uri") return <a href={action.uri} target="_blank" rel="noopener noreferrer" className={className} style={style}>{action.label}</a>;
    return (
      <button type="button" onClick={() => onAction(action)} className={className} style={style}>
        {action.label}
      </button>
    );
  }
  if (node.type === "separator") return <hr style={{ borderColor: node.color ?? "#dfdfdd", margin: "6px 0" }} />;
  const children = Array.isArray(node.contents) ? node.contents : [];
  const horizontal = node.layout === "horizontal" || node.layout === "baseline";
  return (
    <div
      style={{
        display: "flex",
        flexDirection: horizontal ? "row" : "column",
        gap: { none: 0, xs: 2, sm: 4, md: 8, lg: 12 }[node.spacing ?? "none"] ?? 0,
        marginTop: node.margin === "md" ? 8 : node.margin === "sm" ? 4 : undefined,
        flex: node.flex === 0 ? "0 0 auto" : node.flex,
        backgroundColor: node.backgroundColor,
        borderRadius: node.cornerRadius,
        border: node.borderWidth ? `${node.borderWidth} solid ${node.borderColor ?? "#504e49"}` : undefined,
        height: node.height,
        width: node.width,
        padding: node.paddingAll ?? (node.paddingStart || node.paddingTop ? `${node.paddingTop ?? 0} ${node.paddingEnd ?? 0} ${node.paddingBottom ?? 0} ${node.paddingStart ?? 0}` : undefined),
        overflow: node.cornerRadius ? "hidden" : undefined,
        alignItems: horizontal ? "center" : undefined,
      }}
    >
      {children.map((child, index) => <FlexNode key={index} node={child} onAction={onAction} />)}
    </div>
  );
}

const outcomeLabels: Record<string, string> = {
  confirmed: "予約成立 · 예약 성립",
  alternate_offered: "別の時間を提案 · 다른 시간 제안",
  declined: "断られた · 거절",
  no_answer: "応答なし · 응답 없음",
  unknown: "不明 · 불명확",
};

/** Transcripts of simulated calls, with playback in the browser's Korean voice (demo fallback). */
function CallLogPanel({ calls }: { calls: CallLog[] }) {
  function play(call: CallLog) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const voices = window.speechSynthesis.getVoices().filter((voice) => voice.lang.startsWith("ko"));
    for (const turn of call.transcript) {
      const utterance = new SpeechSynthesisUtterance(turn.text);
      utterance.lang = "ko-KR";
      utterance.voice = voices.at(turn.speaker === "ai" ? 0 : -1) ?? null;
      utterance.pitch = turn.speaker === "ai" ? 1.1 : 0.85;
      window.speechSynthesis.speak(utterance);
    }
  }
  return (
    <details className="mx-3 mt-3 rounded-xl bg-white p-3 text-xs text-[#504e49]">
      <summary className="cursor-pointer font-bold">通話ログ · 통화 기록（{calls.length}）</summary>
      <ol className="mt-2 space-y-3">
        {calls.map((call) => (
          <li key={call.attemptId} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold">{call.shopJa} — {outcomeLabels[call.outcome] ?? call.outcome}</span>
              <button type="button" onClick={() => play(call)} className="rounded border border-[#455f54] px-2 py-0.5 text-[#455f54]">再生 · 재생</button>
            </div>
            <ul lang="ko" className="space-y-0.5">
              {call.transcript.map((turn, index) => (
                <li key={index}>
                  <span className="font-bold">{turn.speaker === "ai" ? "AI" : "가게"}:</span> {turn.text}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </details>
  );
}
