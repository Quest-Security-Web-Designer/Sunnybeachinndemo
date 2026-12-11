import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { syncCloudbedsNow } from "@/lib/cloudbeds";

export const dynamic = "force-dynamic";

/** Daily backstop for the Cloudbeds import (the lazy sync on busy pages is the main mechanism). Needs Authorization: Bearer CRON_SECRET. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret ?? ""}`);
  if (!secret || got.length !== want.length || !timingSafeEqual(got, want)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const r = await syncCloudbedsNow({ full: true });
  return NextResponse.json(r, { status: r.ok ? 200 : 502, headers: { "cache-control": "no-store" } });
}
