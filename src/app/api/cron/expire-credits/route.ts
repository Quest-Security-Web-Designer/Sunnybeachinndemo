import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { route } from "@/lib/api";
import { runCreditExpiry } from "@/lib/expiry";

export const dynamic = "force-dynamic";

function sameSecret(a: string, b: string): boolean {
  // Hash first so the comparison is constant-time regardless of length.
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Vercel Cron: daily at 22:00 UTC (= 5 PM America/Jamaica, see vercel.json).
 * Vercel sends "Authorization: Bearer $CRON_SECRET". Idempotent, so safe to call again.
 */
export const GET = route(async (req: Request) => {
  const secret = env.cronSecret;
  if (!secret) {
    if (process.env.NODE_ENV === "production") return Response.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
    // Development without a secret: allowed, so the job can be tried locally.
  } else {
    const auth = req.headers.get("authorization") ?? "";
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (!m || !sameSecret(m[1], secret)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await runCreditExpiry();
  return Response.json({ ok: true, ...result }, { headers: { "cache-control": "no-store" } });
});
