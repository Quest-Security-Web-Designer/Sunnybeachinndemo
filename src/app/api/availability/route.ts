import { NextResponse } from "next/server";
import { availability } from "@/lib/capacity";
import { todayJM, PASSES, type PassKey } from "@/lib/passes";
import { ensureCloudbedsFresh } from "@/lib/cloudbeds";

export const dynamic = "force-dynamic";
const DAYS = 42;

/** Patron date picker: which days can take a group of this size. Booleans only, no capacity numbers. */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const n = Number(sp.get("people"));
  const people = Number.isInteger(n) && n >= 1 && n <= 20 ? n : 1;
  const p = sp.get("pass") ?? "";
  const pass: PassKey = Object.hasOwn(PASSES, p) ? (p as PassKey) : "day";
  await ensureCloudbedsFresh();
  const days = await availability(todayJM(), DAYS, people, pass);
  return NextResponse.json({ days }, { headers: { "cache-control": "no-store" } });
}
