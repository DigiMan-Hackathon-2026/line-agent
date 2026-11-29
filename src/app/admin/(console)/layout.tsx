import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import branding from "@/modules/ansim/branding.json";
import { signOut } from "../login/actions";
import { AdminNav } from "./admin-nav";
import { CallsStoppedBanner } from "./switches/calls-stopped-banner";
import "../admin.css";

export const metadata: Metadata = { title: { default: `${branding.ko} 관리자`, template: `%s | ${branding.ko} 관리자` }, robots: { index: false, follow: false } };

// Operator shell. Every page and action checks access itself (requireAdmin);
// this layout only draws the frame.
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="admin-root min-h-dvh">
      <Suspense fallback={null}>
        <CallsStoppedBanner />
      </Suspense>
      <header className="sticky top-0 z-10 border-b border-[var(--admin-line)] bg-[var(--admin-surface)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <Link href="/admin/phones" className="flex items-center gap-2 text-[15px] font-bold text-[var(--admin-ink)] no-underline">
            <span aria-hidden className="grid size-7 place-items-center rounded-lg bg-[var(--admin-primary)] text-sm text-white">{branding.ja[0]}</span>
            {branding.ko} 관리자
          </Link>
          <form action={signOut}>
            <button type="submit" className="admin-button admin-button-small">로그아웃</button>
          </form>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 md:grid-cols-[180px_1fr]">
        <AdminNav />
        <main className="min-w-0">{children}</main>
      </div>
    </div>
  );
}
