"use server";

import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ADMIN_COOKIE, issueSession, readAdminAccessConfig, SESSION_SECONDS, tokenMatches } from "@/modules/admin/access";

export async function signIn(_previous: { failed: boolean }, form: FormData): Promise<{ failed: boolean }> {
  const config = readAdminAccessConfig(process.env);
  if (!config.token) notFound();
  const candidate = form.get("token");
  if (typeof candidate !== "string" || !tokenMatches(config, candidate)) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return { failed: true };
  }
  const jar = await cookies();
  jar.set(ADMIN_COOKIE, issueSession(config, Date.now())!, {
    httpOnly: true,
    sameSite: "strict",
    secure: (process.env.APP_ORIGIN ?? "").startsWith("https://"),
    path: "/admin",
    maxAge: SESSION_SECONDS,
  });
  redirect("/admin/phones");
}

export async function signOut(): Promise<void> {
  (await cookies()).delete({ name: ADMIN_COOKIE, path: "/admin" });
  redirect("/admin/login");
}
