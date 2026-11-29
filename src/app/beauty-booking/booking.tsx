"use client";

import Script from "next/script";
import { useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useLocale } from "../../components/locale-provider";
import branding from "../../modules/ansim/branding.json";
import { areas, availableTime, categories, closedDay, readBookings, shops, times, type Area, type BeautyCategory, type Booking, type Time } from "../../modules/ansim/beauty-catalog";
import styles from "./booking.module.css";

const copy = {
  ja: {
    brand: "ビューティー予約", headline: "ソウルで楽しむビューティー体験", sub: "カテゴリーとエリアからお店を探せます。",
    demo: "予約デモ", notice: "架空のお店と空き枠を使ったデモです。\n予約はこのブラウザーに保存されます。",
    browse: "お店を探す", my: "予約履歴", area: "エリア", category: "カテゴリー", allCategories: "すべて",
    shops: "体験できるお店", noShops: "このエリアに該当するデモ店舗はありません。", from: "から／人", select: "プランと空き枠を見る",
    japanese: "日本語対応", korean: "韓国語で対応", studioBack: "お店一覧に戻る", plan: "プラン", date: "来店日", time: "来店時間",
    closed: "休み", unavailable: "選択不可", people: "人数", minutes: "分", person: "名", conditions: "予約条件",
    payment: "お店でお支払い", cancellation: "前日18:00までキャンセル無料（例）", timezone: "韓国時間",
    total: "合計", review: "予約内容を確認", edit: "内容を変更", guest: "予約者名の例", sampleName: "HANAKO SATO",
    reviewNote: "デモ用の名前で進めます。\nお店への送信や決済は行いません。",
    submit: "デモ予約を保存", done: "デモ予約を保存しました", doneNote: "予約履歴で、店舗確認の流れやキャンセルを試せます。",
    stepPending: "リクエスト保存", stepShop: "店舗が確認", stepDone: "予約確定", empty: "予約履歴はまだありません。",
    pending: "確認待ちの例", confirmed: "予約確定の例", cancelled: "キャンセル済み", confirm: "店舗確認を試す",
    cancel: "キャンセルする", cancelQuestion: "このデモ予約をキャンセルしますか？", cancelConfirm: "予約をキャンセル", keep: "予約を残す",
    storageError: "このブラウザーに保存できませんでした。設定を確認して、もう一度お試しください。",
    slotError: "この時間は選べなくなりました。別の時間をお選びください。", chat: "LINEに戻る",
  },
  ko: {
    brand: "뷰티 예약", headline: "서울에서 즐기는 뷰티 체험", sub: "분야와 지역을 골라 숍을 찾아보세요.",
    demo: "예약 데모", notice: "가상의 숍과 시간으로 진행해요.\n예약 내용은 이 브라우저에 저장돼요.",
    browse: "숍 찾기", my: "예약 내역", area: "지역", category: "뷰티 분야", allCategories: "전체 분야",
    shops: "체험할 수 있는 숍", noShops: "이 지역에는 선택한 분야의 시연용 숍이 없어요.", from: "부터 / 1인", select: "메뉴와 가능 시간 보기",
    japanese: "일본어 응대", korean: "한국어 응대", studioBack: "숍 목록으로 돌아가기", plan: "메뉴", date: "방문 날짜", time: "방문 시간",
    closed: "휴무", unavailable: "선택 불가", people: "인원", minutes: "분", person: "명", conditions: "예약 조건",
    payment: "숍에서 현장 결제", cancellation: "방문 전날 오후 6시까지 무료 취소 예시", timezone: "한국 시간",
    total: "총액", review: "예약 내용 확인", edit: "내용 바꾸기", guest: "예약자 이름 예시", sampleName: "HANAKO SATO",
    reviewNote: "시연용 이름으로 진행해요.\n숍에 예약 내용이 전송되거나 결제되지 않아요.",
    submit: "데모 예약 저장", done: "데모 예약을 저장했어요", doneNote: "예약 내역에서 숍 확인 흐름과 취소를 체험할 수 있어요.",
    stepPending: "요청 저장", stepShop: "숍 확인", stepDone: "예약 확정", empty: "아직 예약 내역이 없어요.",
    pending: "확인 대기 예시", confirmed: "예약 확정 예시", cancelled: "취소됨", confirm: "숍 확인 체험",
    cancel: "취소하기", cancelQuestion: "이 데모 예약을 취소할까요?", cancelConfirm: "예약 취소", keep: "예약 유지",
    storageError: "이 브라우저에 저장하지 못했어요. 브라우저 설정을 확인한 뒤 다시 시도해 주세요.",
    slotError: "이 시간은 선택할 수 없어요. 다른 시간을 골라 주세요.", chat: "LINE으로 돌아가기",
  },
};

const storageKey = "kuritomo.beauty.booking.v1";
const changeEvent = "kuritomo-beauty-bookings";
const emptySnapshot = () => "[]";

function browserSnapshot() {
  try { return window.localStorage.getItem(storageKey) ?? "[]"; }
  catch { return "[]"; }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(changeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(changeEvent, onChange);
  };
}

function save(bookings: Booking[]) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(bookings)); }
  catch { return false; }
  window.dispatchEvent(new Event(changeEvent));
  return true;
}

type Liff = { init(options: { liffId: string }): Promise<void>; isInClient(): boolean; closeWindow(): void };
const lineSdk = () => (window as Window & { liff?: Liff }).liff;
type View = "browse" | "details" | "review" | "done" | "history";

export function BeautyBooking({ days, liffId }: { days: string[]; liffId: string | null }) {
  const { locale, setLocale } = useLocale();
  const t = copy[locale];
  const format = locale === "ja" ? "ja-JP" : "ko-KR";
  const won = (amount: number) => `${amount.toLocaleString(format)}${locale === "ja" ? "ウォン" : "원"}`;
  const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(format, { timeZone: "UTC", ...options }).format(new Date(`${day}T00:00:00Z`));
  const receiptDay = (day: string) => dayLabel(day, { year: "numeric", month: "short", day: "numeric", weekday: "short" });
  const experienceLanguage = (japanese: boolean) => japanese ? t.japanese : t.korean;
  const [view, setView] = useState<View>("browse");
  const [area, setArea] = useState<Area>("all");
  const [category, setCategory] = useState<BeautyCategory | "all">("all");
  const [shopId, setShopId] = useState<string>();
  const [menuId, setMenuId] = useState<string>();
  const [day, setDay] = useState("");
  const [time, setTime] = useState<Time>();
  const [party, setParty] = useState(1);
  const [doneId, setDoneId] = useState<string>();
  const [cancelId, setCancelId] = useState<string>();
  const [error, setError] = useState<"storage" | "slot">();
  const [inLine, setInLine] = useState(false);
  const initialized = useRef(false);
  const raw = useSyncExternalStore(subscribe, browserSnapshot, emptySnapshot);
  const bookings = useMemo(() => readBookings(raw), [raw]);
  const shop = shops.find((item) => item.id === shopId);
  const menu = shop?.menus.find((item) => item.id === menuId);
  const done = bookings.find((item) => item.id === doneId);
  const visibleShops = shops.filter((item) => (area === "all" || item.area === area) && (category === "all" || item.category === category));
  const ready = Boolean(shop && menu && days.includes(day) && time && availableTime(shop, menu, day, time, bookings));

  function go(next: View) {
    setError(undefined);
    setCancelId(undefined);
    setView(next);
    window.scrollTo({ top: 0 });
  }

  function openShop(id: string) {
    setShopId(id);
    setMenuId(undefined);
    setDay("");
    setTime(undefined);
    setParty(1);
    go("details");
  }

  function book(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shop || !menu || !time || !days.includes(day)) return;
    const current = readBookings(browserSnapshot());
    if (!availableTime(shop, menu, day, time, current)) {
      go("details");
      setTime(undefined);
      setError("slot");
      return;
    }
    const booking: Booking = { id: crypto.randomUUID(), shop: shop.id, menu: menu.id, day, time, party, status: "pending" };
    if (!save([booking, ...current])) { setError("storage"); return; }
    setDoneId(booking.id);
    go("done");
  }

  function update(id: string, status: "confirmed" | "cancelled") {
    const current = readBookings(browserSnapshot());
    const booking = current.find((item) => item.id === id);
    if (!booking || booking.status === "cancelled" || (status === "confirmed" && booking.status !== "pending")) return;
    if (!save(current.map((item) => item.id === id ? { ...item, status } : item))) { setError("storage"); return; }
    setCancelId(undefined);
    setError(undefined);
  }

  function receipt(booking: Booking) {
    const choice = shops.find((item) => item.id === booking.shop)!;
    const option = choice.menus.find((item) => item.id === booking.menu)!;
    return <div className={styles.panel}>
      <div className={styles.cardTitle}><h3>{choice.name[locale]}</h3><span className={styles.pill}>{t[booking.status]}</span></div>
      <dl className={styles.summary}>
        <dt>{t.plan}</dt><dd>{option.name[locale]}</dd>
        <dt>{t.date}</dt><dd>{receiptDay(booking.day)} {booking.time}</dd>
        <dt>{t.people}</dt><dd>{booking.party}{t.person}</dd>
        <dt>{t.total}</dt><dd>{won(option.krw * booking.party)}</dd>
      </dl>
    </div>;
  }

  return (
    <main className={styles.app} lang={locale}>
      {liffId && <Script src="https://static.line-scdn.net/liff/edge/2/sdk.js" onReady={() => {
        const liff = lineSdk();
        if (!liff || initialized.current) return;
        initialized.current = true;
        void liff.init({ liffId }).then(() => setInLine(liff.isInClient())).catch(() => setInLine(false));
      }} />}
      <header className={styles.header}>
        <div><b>{branding[locale]}</b><span>{t.brand}</span></div>
        <div className={styles.languages}>
          <button type="button" lang="ja" aria-pressed={locale === "ja"} onClick={() => setLocale("ja")}>日本語</button>
          <button type="button" lang="ko" aria-pressed={locale === "ko"} onClick={() => setLocale("ko")}>한국어</button>
        </div>
      </header>
      <nav className={styles.nav} aria-label={t.brand}>
        <button type="button" aria-current={view !== "history" ? "page" : undefined} onClick={() => go("browse")}>{t.browse}</button>
        <button type="button" aria-current={view === "history" ? "page" : undefined} onClick={() => go("history")}>{t.my}</button>
      </nav>
      {view === "browse" && <section className={styles.hero}>
        <span>{t.demo}</span><h1>{t.headline}</h1><p>{t.sub}</p>
      </section>}
      <div className={styles.content}>
        <p className={styles.notice}>{t.notice}</p>
        {error && <p role="alert" className={styles.error}>{error === "storage" ? t.storageError : t.slotError}</p>}
        {view === "browse" && <>
          <div className={styles.filters} role="group" aria-label={t.category}>
            <button type="button" aria-pressed={category === "all"} onClick={() => setCategory("all")}>{t.allCategories}</button>
            {(Object.keys(categories) as BeautyCategory[]).map((key) => <button type="button" key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>{categories[key][locale]}</button>)}
          </div>
          <div className={styles.filters} role="group" aria-label={t.area}>{(Object.keys(areas) as Area[]).map((key) => <button type="button" key={key} aria-pressed={area === key} onClick={() => setArea(key)}>{areas[key][locale]}</button>)}</div>
          <h2>{t.shops}</h2>
          {visibleShops.length === 0 && <p className={styles.notice}>{t.noShops}</p>}
          <div className={styles.shops}>{visibleShops.map((item) => <article className={styles.panel} key={item.id}>
            <div className={styles.cardTitle}><span>{categories[item.category][locale]} · {areas[item.area][locale]}</span><span className={styles.pill}>{experienceLanguage(item.japanese)}</span></div>
            <h3>{item.name[locale]}</h3><p className={styles.muted}>{item.station[locale]}</p>
            <div className={styles.shopFooter}><p><b>{won(Math.min(...item.menus.map((choice) => choice.krw)))}</b><small>{t.from}</small></p><button className={styles.outline} type="button" onClick={() => openShop(item.id)}>{t.select}</button></div>
          </article>)}</div>
        </>}
        {view === "details" && shop && <>
          <button className={styles.textButton} type="button" onClick={() => go("browse")}>{t.studioBack}</button>
          <section className={styles.shopHeading}><p>{areas[shop.area][locale]}</p><h1>{shop.name[locale]}</h1><p>{shop.station[locale]}</p><span className={styles.pill}>{experienceLanguage(shop.japanese)}</span></section>
          <section className={styles.panel}><h2>{t.plan}</h2><div className={styles.plans}>{shop.menus.map((item) => <button key={item.id} type="button" aria-pressed={menuId === item.id} onClick={() => { setMenuId(item.id); setTime(undefined); }}>
            <span><b>{item.name[locale]}</b><small>{item.minutes}{t.minutes}</small></span><strong>{won(item.krw)}</strong>
          </button>)}</div></section>
          <section className={styles.panel}><h2>{t.date}</h2><div className={styles.dates}>
            {days.map((date) => <button key={date} type="button" aria-label={`${receiptDay(date)}${closedDay(date) ? ` ${t.closed}` : ""}`} disabled={closedDay(date)} aria-pressed={day === date} onClick={() => { setDay(date); setTime(undefined); }}>
              <small>{dayLabel(date, { weekday: "short" })}</small><b>{dayLabel(date, { month: "numeric", day: "numeric" })}</b>{closedDay(date) && <small>{t.closed}</small>}
            </button>)}
          </div></section>
          {day && menu && <section className={styles.panel}><h2>{t.time} <small>{t.timezone}</small></h2><div className={styles.times}>{times.map((slot) => {
            const available = availableTime(shop, menu, day, slot, bookings);
            return <button type="button" key={slot} aria-pressed={time === slot} disabled={!available} onClick={() => setTime(slot)}>{slot}{!available && <small>{t.unavailable}</small>}</button>;
          })}</div></section>}
          <section className={styles.panel}><label className={styles.party}>{t.people}<select value={party} onChange={(event) => setParty(Number(event.target.value))}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}{t.person}</option>)}</select></label>
            <h2>{t.conditions}</h2><p className={styles.muted}>{t.payment}<br />{t.cancellation}</p>
          </section>
          <div className={styles.checkout}><div><span>{t.total}</span><strong aria-live="polite">{menu ? won(menu.krw * party) : "—"}</strong></div><button type="button" className={styles.primary} disabled={!ready} onClick={() => go("review")}>{t.review}</button></div>
        </>}
        {view === "review" && shop && menu && time && <form onSubmit={book}>
          <h1>{t.review}</h1>
          <div className={styles.panel}><h2>{shop.name[locale]}</h2><dl className={styles.summary}>
            <dt>{t.plan}</dt><dd>{menu.name[locale]}</dd><dt>{t.date}</dt><dd>{receiptDay(day)} {time} ({t.timezone})</dd>
            <dt>{t.people}</dt><dd>{party}{t.person}</dd><dt>{t.guest}</dt><dd>{t.sampleName}</dd><dt>{t.total}</dt><dd>{won(menu.krw * party)}</dd>
          </dl><p className={styles.muted}>{experienceLanguage(shop.japanese)}<br />{t.payment}<br />{t.cancellation}</p></div>
          <p className={styles.notice}>{t.reviewNote}</p><button className={styles.primary} type="submit">{t.submit}</button>
          <button className={styles.textButton} type="button" onClick={() => go("details")}>{t.edit}</button>
        </form>}
        {view === "done" && done && <section>
          <h1>{t.done}</h1><p className={styles.muted}>{t.doneNote}</p>
          <ol className={styles.steps}><li aria-current="step">{t.stepPending}</li><li>{t.stepShop}</li><li>{t.stepDone}</li></ol>
          {receipt(done)}
          <button className={styles.primary} type="button" onClick={() => go("history")}>{t.my}</button>
          {inLine && <button className={styles.textButton} type="button" onClick={() => lineSdk()?.closeWindow()}>{t.chat}</button>}
        </section>}
        {view === "history" && <section>
          <h1>{t.my}</h1>{bookings.length === 0 && <p className={styles.notice}>{t.empty}</p>}
          {bookings.map((booking) => <article className={styles.historyItem} key={booking.id}>
            {receipt(booking)}
            {booking.status === "pending" && <button type="button" className={styles.outline} onClick={() => update(booking.id, "confirmed")}>{t.confirm}</button>}
            {booking.status !== "cancelled" && (cancelId === booking.id ? <div className={styles.cancel}>
              <p>{t.cancelQuestion}</p><button type="button" className={styles.outline} onClick={() => update(booking.id, "cancelled")}>{t.cancelConfirm}</button><button type="button" className={styles.textButton} onClick={() => setCancelId(undefined)}>{t.keep}</button>
            </div> : <button type="button" className={styles.textButton} onClick={() => setCancelId(booking.id)}>{t.cancel}</button>)}
          </article>)}
        </section>}
      </div>
    </main>
  );
}
