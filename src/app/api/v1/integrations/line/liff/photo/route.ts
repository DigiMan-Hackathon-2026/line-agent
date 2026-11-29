import { LIFF_PHOTO_MAX_BYTES, verifyLiffIdToken } from "../../../../../../../modules/ansim/liff-photo.server";
import { getLineAgentRuntime } from "../../../../../../../modules/line-agent/runtime.server";
import { createMethodNotAllowedHandler } from "../../../../../../../server/api-response";

const methodNotAllowed = createMethodNotAllowedHandler(["POST"]);
export const GET = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;

const noStore = { "cache-control": "no-store" };

// The LIFF masking page posts the already masked JPEG here with the user's LIFF ID token,
// then sends the returned URL into the chat with liff.sendMessages.
export async function POST(request: Request) {
  const { liffPhotos, liffLoginChannelId } = getLineAgentRuntime();
  if (!liffPhotos || !liffLoginChannelId) return new Response(null, { status: 404, headers: noStore });
  const idToken = /^Bearer (\S{1,4096})$/u.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!idToken) return new Response(null, { status: 401, headers: noStore });
  if (Number(request.headers.get("content-length") ?? 0) > LIFF_PHOTO_MAX_BYTES) return new Response(null, { status: 413, headers: noStore });
  const user = await verifyLiffIdToken(idToken, liffLoginChannelId).catch(() => null);
  if (!user) return new Response(null, { status: 401, headers: noStore });
  const image = Buffer.from(await request.arrayBuffer());
  if (image.length > LIFF_PHOTO_MAX_BYTES) return new Response(null, { status: 413, headers: noStore });
  const url = await liffPhotos.save(user, image);
  if (!url) return new Response(null, { status: 415, headers: noStore });
  return Response.json({ url }, { headers: noStore });
}
