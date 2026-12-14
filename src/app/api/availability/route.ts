import { NextResponse } from "next/server";
import { availability } from "@/lib/capacity";
import { todayJM, PASSES, type PassKey } from "@/lib/passes";
import { ensureCloudbedsFresh } from "@/lib/cloudbeds";

export const dynamic = "force-dynamic";
const DAYS = 42;

/** Patron date picker: which days can take a group of this size. Booleans only, no capacity numbers. */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const p = sp.get("pass") ?? "";
  const pass: PassKey = Object.hasOwn(PASSES, p) ? (p as PassKey) : "day";
  // One checkout = one pass: the group size comes from the pass, never from the query (a free "people"
  // value would let anyone step through sizes and read each day's remaining capacity).
  const people = pass === "family" ? 4 : 1;
  await ensureCloudbedsFresh();
  const days = await availability(todayJM(), DAYS, people, pass);
  return NextResponse.json({ days }, { headers: { "cache-control": "no-store" } });
}
