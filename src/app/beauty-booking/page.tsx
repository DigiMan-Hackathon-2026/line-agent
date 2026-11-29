import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { lineLiffId } from "../../modules/line-agent/line/liff";
import { BeautyBooking } from "./booking";
import { bookingDates } from "../../modules/ansim/beauty-catalog";

export const metadata: Metadata = { title: "ビューティー予約 · 뷰티 예약", robots: { index: false, follow: false } };

async function BookingPage() {
  await connection();
  const liffId = lineLiffId(process.env.ANSIM_BEAUTY_BOOKING_LIFF_URL);
  if (!liffId && process.env.NODE_ENV === "production" && process.env.APP_ENV !== "local") notFound();
  return <BeautyBooking days={bookingDates(new Date().toISOString())} liffId={liffId} />;
}

export default function Page() {
  return <Suspense fallback={<p role="status">読み込み中… · 불러오는 중…</p>}><BookingPage /></Suspense>;
}
