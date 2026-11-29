import { getLineAgentRuntime } from "../../../../../../modules/line-agent/runtime.server";
import { sameToken } from "../../../../../../modules/line-agent/tokens";

// Called by the LINE container over the shared ECS task's loopback interface.
// The public load balancer does not route this endpoint.
export async function POST(request: Request) {
  const { clinicCalls, clinicCallToken } = getLineAgentRuntime();
  if (!clinicCalls || !clinicCallToken) return new Response(null, { status: 404 });
  const auth = request.headers.get("authorization") ?? "";
  if (!sameToken(auth, `Bearer ${clinicCallToken}`)) return new Response(null, { status: 401 });
  const raw = await request.text();
  if (raw.length > 4096) return new Response(null, { status: 413 });
  const body = await new Response(raw).json().catch(() => null);
  const userId: unknown = body?.userId;
  if (typeof userId !== "string" || !/^U[0-9a-f]{32}$/iu.test(userId)) return new Response(null, { status: 400 });

  if (body.kind === "offer") {
    const { name, address, opening } = body.clinic ?? {};
    if (typeof name !== "string" || !name || name.length > 120
        || typeof address !== "string" || !address || address.length > 300
        || typeof opening?.url !== "string" || opening.url.length > 1024
        || typeof opening.checkedAt !== "string") return new Response(null, { status: 400 });
    const action = await clinicCalls.offer(userId, { name, address, opening });
    return Response.json({ action }, { headers: { "cache-control": "no-store" } });
  }
  if (body.kind === "name" && typeof body.name === "string" && body.name.trim().length > 0 && body.name.length <= 60) {
    const message = await clinicCalls.offerByName(userId, body.name.trim(), body.strict !== false);
    return Response.json({ message }, { headers: { "cache-control": "no-store" } });
  }
  if (body.kind === "action" && typeof body.data === "string" && body.data.length <= 100
      && typeof body.replyToken === "string" && body.replyToken.length > 0 && body.replyToken.length <= 512) {
    await clinicCalls.handle(userId, body.data, body.replyToken);
    return new Response(null, { status: 204 });
  }
  return new Response(null, { status: 400 });
}
