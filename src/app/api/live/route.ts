import { NextResponse } from "next/server";
import { live } from "@/lib/capacity";
import { todayJM } from "@/lib/passes";
import { opsAuthorized, OPS_REALM } from "@/lib/opsauth";

export const dynamic = "force-dynamic";
/** Staff/admin live tracker: today only. (Patrons use /api/availability, which never returns numbers.) */
export async function GET(req: Request) {
  // Defence in depth: the middleware checks this too.
  if (!opsAuthorized(req.headers.get("authorization"))) return new NextResponse("Staff only.", { status: 401, headers: { "WWW-Authenticate": OPS_REALM, "Cache-Control": "no-store" } });
  return NextResponse.json(await live(todayJM()), { headers: { "cache-control": "no-store" } });
}
