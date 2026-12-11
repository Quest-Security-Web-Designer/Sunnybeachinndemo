import { NextResponse, type NextRequest } from "next/server";
import { opsAuthorized, OPS_REALM } from "./lib/opsauth";

const OPS = /^\/(admin|staff|kitchen)(\/|$)|^\/api\/live(\/|$)/;

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  // Staff/admin pages (and their server-action POSTs) need the staff password.
  if (OPS.test(path) && !opsAuthorized(req.headers.get("authorization"))) {
    return new NextResponse("Staff only.", { status: 401, headers: { "WWW-Authenticate": OPS_REALM, "Cache-Control": "no-store" } });
  }
  if (path.startsWith("/api/")) return NextResponse.next();

  // Optional canonical-host redirect. Only active when CANONICAL_HOST is set
  // (e.g. passes.thesunnybeachinn.com): page GET/HEAD requests that arrive on a
  // *.vercel.app host get a 308 to the same path + query on the canonical host.
  const canonical = process.env.CANONICAL_HOST?.trim().toLowerCase();
  if (!canonical) return NextResponse.next();
  if (req.method !== "GET" && req.method !== "HEAD") return NextResponse.next();
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(":")[0].toLowerCase();
  if (!host.endsWith(".vercel.app") || host === canonical) return NextResponse.next();
  const url = new URL(path + req.nextUrl.search, `https://${canonical}`);
  return NextResponse.redirect(url, 308);
}

export const config = {
  // Pages (no Next internals or files) plus the staff live-count API.
  matcher: ["/((?!api/|_next/|.*\\..*).*)", "/api/live"],
};
