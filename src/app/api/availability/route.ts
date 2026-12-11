import { NextResponse } from "next/server";
import { availability } from "@/lib/capacity";
import { todayJM } from "@/lib/passes";
import { ensureCloudbedsFresh } from "@/lib/cloudbeds";

export const dynamic = "force-dynamic";
const DAYS = 42;

/** Patron date picker: which days can take a group of this size. Booleans only, no capacity numbers. */
export async function GET(req: Request) {
  const n = Number(new URL(req.url).searchParams.get("people"));
  const people = Number.isInteger(n) && n >= 1 && n <= 20 ? n : 1;
  await ensureCloudbedsFresh();
  const days = await availability(todayJM(), DAYS, people);
  return NextResponse.json({ days }, { headers: { "cache-control": "no-store" } });
}
