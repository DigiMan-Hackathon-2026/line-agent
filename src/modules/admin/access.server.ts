import "server-only";

import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { requestOrigin, simulatorAllowed } from "../line-agent/simulator-access";
import { ADMIN_COOKIE, adminAccess, readAdminAccessConfig } from "./access";

export async function currentAdminAccess(): Promise<"off" | "login" | "open"> {
  await connection();
  const [list, jar] = await Promise.all([headers(), cookies()]);
  const loopback = simulatorAllowed(requestOrigin((name) => list.get(name)), null, null);
  return adminAccess(readAdminAccessConfig(process.env), { loopback, cookie: jar.get(ADMIN_COOKIE)?.value, nowMs: Date.now() });
}

/** For dashboard pages and every server action: 404 when off, the sign-in page when signed out. */
export async function requireAdmin(): Promise<void> {
  const access = await currentAdminAccess();
  if (access === "off") notFound();
  if (access === "login") redirect("/admin/login");
}
