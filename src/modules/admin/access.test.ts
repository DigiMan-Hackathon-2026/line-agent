import { describe, expect, it } from "vitest";
import { adminAccess, issueSession, readAdminAccessConfig, sessionValid, tokenMatches } from "./access";

const token = "t".repeat(32);
const nowMs = Date.parse("2026-11-29T05:00:00.000Z");

describe("admin access", () => {
  it("is off outside local without a long enough token", () => {
    expect(adminAccess(readAdminAccessConfig({ APP_ENV: "preview" }), { loopback: true, cookie: null, nowMs })).toBe("off");
    expect(adminAccess(readAdminAccessConfig({ APP_ENV: "preview", ADMIN_ACCESS_TOKEN: "short" }), { loopback: false, cookie: null, nowMs })).toBe("off");
  });

  it("opens for loopback requests only when running locally", () => {
    expect(adminAccess(readAdminAccessConfig({ APP_ENV: "local" }), { loopback: true, cookie: null, nowMs })).toBe("open");
    expect(adminAccess(readAdminAccessConfig({ APP_ENV: "local" }), { loopback: false, cookie: null, nowMs })).toBe("off");
    expect(adminAccess(readAdminAccessConfig({ APP_ENV: "preview", ADMIN_ACCESS_TOKEN: token }), { loopback: true, cookie: null, nowMs })).toBe("login");
  });

  it("accepts its own unexpired session and nothing else", () => {
    const config = readAdminAccessConfig({ APP_ENV: "production", ADMIN_ACCESS_TOKEN: token });
    expect(tokenMatches(config, ` ${token} `)).toBe(true);
    expect(tokenMatches(config, "wrong")).toBe(false);
    const cookie = issueSession(config, nowMs)!;
    expect(adminAccess(config, { loopback: false, cookie, nowMs })).toBe("open");
    expect(sessionValid(config, cookie, nowMs + 13 * 60 * 60 * 1000)).toBe(false);
    const rotated = readAdminAccessConfig({ APP_ENV: "production", ADMIN_ACCESS_TOKEN: "u".repeat(32) });
    expect(sessionValid(rotated, cookie, nowMs)).toBe(false);
    const [expires] = cookie.split(".");
    expect(sessionValid(config, `${Number(expires) + 1000}.${cookie.split(".")[1]}`, nowMs)).toBe(false);
  });
});
