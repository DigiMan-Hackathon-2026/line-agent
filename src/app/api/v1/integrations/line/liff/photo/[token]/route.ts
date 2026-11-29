import { getLineAgentRuntime } from "../../../../../../../../modules/line-agent/runtime.server";
import { createMethodNotAllowedHandler } from "../../../../../../../../server/api-response";

type RouteContext = { params: Promise<{ token: string }> };

const methodNotAllowed = createMethodNotAllowedHandler(["GET"]);
export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;

// Public on purpose: LINE shows a liff.sendMessages image by fetching this URL. The 32-character
// random token is the only key, and the file disappears an hour after the upload.
export async function GET(_request: Request, { params }: RouteContext) {
  const photo = await getLineAgentRuntime().liffPhotos?.read((await params).token);
  if (!photo) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  return new Response(new Uint8Array(photo.image), {
    headers: { "content-type": photo.mime, "cache-control": "private, no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer" },
  });
}
