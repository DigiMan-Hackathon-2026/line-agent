import { describe, expect, it, vi } from "vitest";
import { LiffPhotos, verifyLiffIdToken } from "./liff-photo.server";
import { MemoryUserStateStore } from "./user-state";

vi.mock("server-only", () => ({}));

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const user = `U${"a".repeat(32)}`;

describe("LIFF masked photos", () => {
  it("serves an upload for an hour and hands it back only to its owner through this server's URL", async () => {
    let now = 0;
    const photos = new LiffPhotos(new MemoryUserStateStore(), "https://app.test", () => now);
    const url = await photos.save(user, jpeg);
    expect(url).toMatch(/^https:\/\/app\.test\/api\/v1\/integrations\/line\/liff\/photo\/[\w-]{32}$/u);
    const token = url!.split("/").at(-1)!;
    expect(await photos.read(token)).toEqual({ mime: "image/jpeg", image: jpeg });
    expect(await photos.forMessage(url!, user)).toEqual(jpeg);
    expect(await photos.forMessage(url!, `U${"b".repeat(32)}`)).toBeNull();
    expect(await photos.forMessage(url!.replace("app.test", "evil.test"), user)).toBeNull();
    expect(await photos.forMessage(`${url}?x=1`, user)).toBeNull();
    now = 60 * 60 * 1000;
    expect(await photos.read(token)).toBeNull();
    expect(await photos.forMessage(url!, user)).toBeNull();
  });

  it("refuses files that are not JPEG or PNG, or larger than 1 MB", async () => {
    const photos = new LiffPhotos(new MemoryUserStateStore(), "https://app.test");
    expect(await photos.save(user, Buffer.from("GIF89a"))).toBeNull();
    expect(await photos.save(user, Buffer.concat([jpeg, Buffer.alloc(1_000_000)]))).toBeNull();
    expect(await photos.read("../../etc/passwd")).toBeNull();
  });

  it("takes the user id only from LINE's verification of the ID token", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ sub: user, aud: "123" }));
    expect(await verifyLiffIdToken("token", "123", fetcher)).toBe(user);
    expect(String(fetcher.mock.calls[0]![1]!.body)).toBe("id_token=token&client_id=123");
    fetcher.mockResolvedValueOnce(Response.json({ error: "invalid_request" }, { status: 400 }));
    expect(await verifyLiffIdToken("expired", "123", fetcher)).toBeNull();
    fetcher.mockResolvedValueOnce(Response.json({ sub: "not-a-user" }));
    expect(await verifyLiffIdToken("odd", "123", fetcher)).toBeNull();
  });
});
