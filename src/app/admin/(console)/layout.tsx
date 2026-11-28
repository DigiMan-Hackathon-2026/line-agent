import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "../login/actions";
import "../admin.css";

export const metadata: Metadata = { title: { default: "관리자", template: "%s | 도레도레 관리자" }, robots: { index: false, follow: false } };

// Operator shell. Every page and action checks access itself (requireAdmin);
// this layout only draws the frame.
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="admin-root min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-[var(--admin-line)] bg-[var(--admin-surface)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <Link href="/admin/phones" className="flex items-center gap-2 text-[15px] font-bold text-[var(--admin-ink)] no-underline">
            <span aria-hidden className="grid size-7 place-items-center rounded-lg bg-[var(--admin-primary)] text-sm text-white">ド</span>
            도레도레 관리자
          </Link>
          <form action={signOut}>
            <button type="submit" className="admin-button admin-button-small">로그아웃</button>
          </form>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 md:grid-cols-[180px_1fr]">
        <nav aria-label="관리 메뉴" className="flex gap-1 md:flex-col">
          <Link href="/admin/phones" aria-current="page" className="admin-nav-item">
            <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" /></svg>
            AI 전화 번호부
          </Link>
        </nav>
        <main className="min-w-0">{children}</main>
      </div>
    </div>
  );
}
