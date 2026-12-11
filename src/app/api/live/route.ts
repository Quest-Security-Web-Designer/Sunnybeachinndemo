import { NextResponse } from "next/server";
import { live } from "@/lib/capacity";
import { todayJM } from "@/lib/passes";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const d = new URL(req.url).searchParams.get("date") ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : todayJM();
  return NextResponse.json(await live(date), { headers: { "cache-control": "no-store" } });
}
