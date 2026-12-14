import { NextResponse, type NextRequest } from "next/server";
import { opsAuthorized, OPS_REALM } from "./lib/opsauth";

const OPS = /^\/(admin|staff|kitchen)(\/|$)|^\/api\/live(\/|$)/;

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  // Staff/admin pages (and their server-action POSTs) need the staff password.
  if (OPS.test(path) && !opsAuthorized(req.headers.get("authorization"))) {
    return new NextResponse("Staff only.", { status: 401, headers: { "WWW-Authenticate": OPS_REALM, "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors 'none'", "X-Content-Type-Options": "nosniff" } });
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
  // Build the target piece by piece so it can never leave the canonical host ('//evil', '/\\evil' etc.).
  if (!/^[a-z0-9.-]+$/.test(canonical)) return NextResponse.next();
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return NextResponse.next();
  const url = new URL(`https://${canonical}`);
  url.pathname = path;
  url.search = req.nextUrl.search;
  if (url.host !== canonical) return NextResponse.next();
  return NextResponse.redirect(url, 308);
}

export const config = {
  // Pages (no Next internals or files) plus the staff live-count API.
  matcher: ["/((?!api/|_next/|.*\\..*).*)", "/api/live"],
};
