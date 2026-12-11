import { NextResponse, after } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { syncReservation, propertyId } from "@/lib/cloudbeds";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * Constant-time check against CLOUDBEDS_WEBHOOK_SECRET (hashed first, so lengths always match). The secret comes
 * in the X-SBI-Webhook header (registered as Cloudbeds' auth header) or, as a fallback in case Cloudbeds does not
 * send that header, in the ?token= query string of the registered URL (scripts/cloudbeds-webhooks.mjs --token-in-url).
 * Never logged.
 */
function authorized(req: Request, secret: string): boolean {
  const header = req.headers.get("x-sbi-webhook")?.trim() ?? "";
  const token = new URL(req.url).searchParams.get("token")?.trim() ?? "";
  const ok = (v: string) => !!v && timingSafeEqual(digest(v), digest(secret));
  return ok(header) || ok(token);
}

/** JSON or form-encoded body → flat record. Anything unreadable → {}. */
async function readBody(req: Request): Promise<Record<string, unknown>> {
  const text = (await req.text().catch(() => "")).slice(0, 64 * 1024);
  if (!text.trim()) return {};
  try {
    const j = JSON.parse(text);
    if (j && typeof j === "object" && !Array.isArray(j)) return j as Record<string, unknown>;
  } catch { /* not JSON */ }
  return Object.fromEntries(new URLSearchParams(text));
}

const field = (b: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) { const v = b[k]; if (typeof v === "string" || typeof v === "number") return String(v).trim(); }
  return "";
};

/**
 * Cloudbeds webhooks (reservation/created, reservation/status_changed). Registered with
 * authHeaderName X-SBI-Webhook (see scripts/cloudbeds-webhooks.mjs). Answers 200 at once and re-imports
 * the reservation after the response (one or two read-only Cloudbeds calls).
 */
export async function POST(req: Request) {
  const secret = process.env.CLOUDBEDS_WEBHOOK_SECRET?.trim();
  if (!secret) return json({ ok: false, error: "webhook not configured" }, 503);
  if (!authorized(req, secret)) return json({ ok: false, error: "unauthorized" }, 401);
  const body = await readBody(req);
  const rid = field(body, "reservationID", "reservationId");
  const pid = field(body, "propertyID", "propertyId", "propertyID_str", "propertyId_str");
  if (pid && pid !== propertyId()) return json({ ok: true, ignored: "other property" });
  if (!/^[A-Za-z0-9-]{1,40}$/.test(rid)) return json({ ok: true, ignored: "no reservation id" });
  after(async () => { await syncReservation(rid); });
  return json({ ok: true });
}
