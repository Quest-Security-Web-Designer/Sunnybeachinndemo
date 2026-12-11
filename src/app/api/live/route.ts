import { NextResponse } from "next/server";
import { live } from "@/lib/capacity";
import { todayJM } from "@/lib/passes";

export const dynamic = "force-dynamic";
/** Staff/admin live tracker: today only. (Patrons use /api/availability, which never returns numbers.) */
export async function GET() {
  return NextResponse.json(await live(todayJM()), { headers: { "cache-control": "no-store" } });
}
