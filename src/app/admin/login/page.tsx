import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { currentAdminAccess } from "@/modules/admin/access.server";
import { LoginForm } from "./login-form";
import "../admin.css";

export const metadata: Metadata = { title: "관리자 로그인", robots: { index: false, follow: false } };

async function Gate() {
  const access = await currentAdminAccess();
  if (access === "off") notFound();
  if (access === "open") redirect("/admin/phones");
  return <LoginForm />;
}

export default function AdminLoginPage() {
  return (
    <main className="admin-root min-h-dvh px-4">
      <Suspense fallback={null}>
        <Gate />
      </Suspense>
    </main>
  );
}
