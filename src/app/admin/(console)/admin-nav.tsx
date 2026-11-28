"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  {
    href: "/admin/phones",
    label: "AI 전화 번호부",
    icon: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
  },
  { href: "/admin/calls", label: "통화 기록", icon: "M4 6h16M4 12h16M4 18h10" },
  { href: "/admin/status", label: "서비스 상태", icon: "M22 12h-4l-3 9L9 3l-3 9H2" },
  { href: "/admin/line", label: "LINE 발송량", icon: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" },
] as const;

export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="관리 메뉴" className="flex gap-1 overflow-x-auto md:flex-col">
      {ITEMS.map((item) => (
        <Link key={item.href} href={item.href} aria-current={pathname.startsWith(item.href) ? "page" : undefined} className="admin-nav-item shrink-0">
          <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={item.icon} /></svg>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
