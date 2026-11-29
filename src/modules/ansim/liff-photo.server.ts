import "server-only";

import { randomBytes } from "node:crypto";
import type { UserStateStore } from "./user-state";

// A photo the user masked in the LIFF page. liff.sendMessages can only post an image by
// HTTPS URL, so the masked file is served from here for an hour (long enough to view it
// in the chat) and the agent reads it back when that image message reaches the webhook.
export const LIFF_PHOTO_PATH = "/api/v1/integrations/line/liff/photo/";
export const LIFF_PHOTO_TTL_MS = 60 * 60 * 1000;
// The same file is the preview image, and LINE caps previews at 1 MB.
export const LIFF_PHOTO_MAX_BYTES = 1_000_000;
const VERIFY_URL = "https://api.line.me/oauth2/v2.1/verify";
const TOKEN = /^[\w-]{32}$/u;

type Stored = { owner: string; mime: string; image: string };

// LINE image messages take JPEG or PNG only.
function mimeOf(image: Buffer): "image/jpeg" | "image/png" | null {
  if (image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (image.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}
type Fetch = typeof fetch;

export class LiffPhotos {
  constructor(private readonly state: UserStateStore, private readonly origin: string, private readonly now = Date.now) {}

  /** Keeps a JPEG or PNG for an hour and returns its public URL; null when the file is not one. */
  async save(owner: string, image: Buffer): Promise<string | null> {
    const mime = mimeOf(image);
    if (!mime || image.length > LIFF_PHOTO_MAX_BYTES) return null;
    const token = randomBytes(24).toString("base64url");
    const value: Stored = { owner, mime, image: image.toString("base64") };
    await this.state.set("liff_photo", token, value, this.now() + LIFF_PHOTO_TTL_MS);
    return `${new URL(this.origin).origin}${LIFF_PHOTO_PATH}${token}`;
  }

  async read(token: string): Promise<{ mime: string; image: Buffer } | null> {
    if (!TOKEN.test(token)) return null;
    const stored = await this.state.get<Stored>("liff_photo", token, this.now());
    return stored ? { mime: stored.mime, image: Buffer.from(stored.image, "base64") } : null;
  }

  /**
   * The image behind a chat photo sent from the LIFF page. Only URLs this server issued, and only
   * to the user who uploaded them: any other external image is ignored and never fetched.
   */
  async forMessage(url: string, user: string): Promise<Buffer | null> {
    const parsed = URL.parse(url);
    if (!parsed || parsed.origin !== new URL(this.origin).origin || parsed.search || parsed.hash
        || !parsed.pathname.startsWith(LIFF_PHOTO_PATH)) return null;
    const token = parsed.pathname.slice(LIFF_PHOTO_PATH.length);
    if (!TOKEN.test(token)) return null;
    const stored = await this.state.get<Stored>("liff_photo", token, this.now());
    return stored?.owner === user ? Buffer.from(stored.image, "base64") : null;
  }
}

/** LINE checks the signature, expiry and audience (the LINE Login channel); returns the user id. */
export async function verifyLiffIdToken(idToken: string, channelId: string, fetcher: Fetch = fetch): Promise<string | null> {
  const response = await fetcher(VERIFY_URL, {
    method: "POST",
    body: new URLSearchParams({ id_token: idToken, client_id: channelId }),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as { sub?: unknown } | null;
  return typeof body?.sub === "string" && /^U[0-9a-f]{32}$/iu.test(body.sub) ? body.sub : null;
}
