import { NextResponse, type NextRequest } from "next/server";

// Optional canonical-host redirect. Only active when CANONICAL_HOST is set
// (e.g. passes.thesunnybeachinn.com): page GET/HEAD requests that arrive on a
// *.vercel.app host get a 308 to the same path + query on the canonical host.
// POST (server actions), /api/*, /_next/* and static files are never redirected.
export function middleware(req: NextRequest) {
  const canonical = process.env.CANONICAL_HOST?.trim().toLowerCase();
  if (!canonical) return NextResponse.next();
  if (req.method !== "GET" && req.method !== "HEAD") return NextResponse.next();
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(":")[0].toLowerCase();
  if (!host.endsWith(".vercel.app") || host === canonical) return NextResponse.next();
  const url = new URL(req.nextUrl.pathname + req.nextUrl.search, `https://${canonical}`);
  return NextResponse.redirect(url, 308);
}

export const config = {
  // Skip API routes, Next internals and anything that looks like a file (has an extension).
  matcher: ["/((?!api/|_next/|.*\\..*).*)"],
};
