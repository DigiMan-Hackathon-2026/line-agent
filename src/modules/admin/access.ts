// Who may open /admin. Locally a loopback request is enough. Anywhere else the
// operator signs in with ADMIN_ACCESS_TOKEN and gets a 12-hour signed cookie;
// rotating the token ends every session. Without a token the dashboard is off.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const ADMIN_COOKIE = "doredore_admin";
export const SESSION_SECONDS = 12 * 60 * 60;
const MIN_TOKEN_LENGTH = 24;

export type AdminAccessConfig = { token: string | null; localBypass: boolean };

export function readAdminAccessConfig(env: Readonly<Record<string, string | undefined>>): AdminAccessConfig {
  const token = env.ADMIN_ACCESS_TOKEN?.trim() ?? "";
  const appEnv = env.APP_ENV ?? "local";
  return { token: token.length >= MIN_TOKEN_LENGTH ? token : null, localBypass: appEnv === "local" || appEnv === "test" };
}

function sessionKey(token: string): Buffer {
  return createHash("sha256").update(`doredore-admin-session:${token}`).digest();
}

function sign(token: string, expiresAt: number): string {
  return createHmac("sha256", sessionKey(token)).update(String(expiresAt)).digest("base64url");
}

function same(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

export function tokenMatches(config: AdminAccessConfig, candidate: string): boolean {
  return config.token !== null && same(candidate.trim(), config.token);
}

export function issueSession(config: AdminAccessConfig, nowMs: number): string | null {
  if (!config.token) return null;
  const expiresAt = nowMs + SESSION_SECONDS * 1000;
  return `${expiresAt}.${sign(config.token, expiresAt)}`;
}

export function sessionValid(config: AdminAccessConfig, cookie: string | null | undefined, nowMs: number): boolean {
  if (!config.token || !cookie) return false;
  const match = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(cookie);
  if (!match) return false;
  const expiresAt = Number(match[1]);
  return expiresAt > nowMs && expiresAt <= nowMs + SESSION_SECONDS * 1000 && same(match[2]!, sign(config.token, expiresAt));
}

/** off: no token outside local (404). login: show the sign-in form. open: the request may use the dashboard. */
export function adminAccess(config: AdminAccessConfig, request: { loopback: boolean; cookie: string | null | undefined; nowMs: number }): "off" | "login" | "open" {
  if (config.localBypass && request.loopback) return "open";
  if (!config.token) return "off";
  return sessionValid(config, request.cookie, request.nowMs) ? "open" : "login";
}
