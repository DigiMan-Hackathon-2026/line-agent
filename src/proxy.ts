import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, adminAccess, readAdminAccessConfig } from "./modules/admin/access";
import { requestOrigin, simulatorAllowed } from "./modules/line-agent/simulator-access";

// The LINE agent's simulator and call console answer only on this machine (or with the
// simulator token). Checking here, before the page renders, makes a request through the
// public address a plain 404 with nothing of the page in it.
function devTools(request: NextRequest) {
  const token = request.headers.get("x-simulator-token") ?? request.nextUrl.searchParams.get("token");
  const expected = process.env.LINE_AGENT_SIMULATOR_TOKEN?.trim() || null;
  if (simulatorAllowed(requestOrigin((name) => request.headers.get(name)), token, expected && expected.length >= 16 ? expected : null)) return NextResponse.next();
  return new NextResponse(null, { status: 404 });
}

// The admin dashboard: 404 when it is off, the sign-in page when signed out. Pages and
// server actions check again themselves; this keeps the status codes honest.
function admin(request: NextRequest) {
  const loopback = simulatorAllowed(requestOrigin((name) => request.headers.get(name)), null, null);
  const access = adminAccess(readAdminAccessConfig(process.env), { loopback, cookie: request.cookies.get(ADMIN_COOKIE)?.value, nowMs: Date.now() });
  if (access === "off") return new NextResponse(null, { status: 404 });
  const signIn = request.nextUrl.pathname === "/admin/login";
  if (access === "open" || signIn) return NextResponse.next();
  if (request.method !== "GET" && request.method !== "HEAD") return new NextResponse(null, { status: 403 });
  return NextResponse.redirect(new URL("/admin/login", request.url));
}

export function proxy(request: NextRequest) {
  return request.nextUrl.pathname.startsWith("/admin") ? admin(request) : devTools(request);
}

export const config = { matcher: ["/dev/:path*", "/api/v1/dev/:path*", "/admin", "/admin/:path*"] };
