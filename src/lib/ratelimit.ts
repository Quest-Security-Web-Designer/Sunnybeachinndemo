import "server-only";
import { prisma } from "./db";

/**
 * Fixed-window rate limiter stored in Postgres (works across serverless instances).
 * Returns ok=false once `limit` hits within `windowSec`.
 */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<{ ok: boolean; count: number; retryAfterSec: number }> {
  const rows = await prisma.$queryRaw<{ count: number; windowStart: Date }[]>`
    INSERT INTO "RateLimit" ("key", "windowStart", "count") VALUES (${key}, now(), 1)
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."windowStart" < now() - make_interval(secs => ${windowSec}) THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" < now() - make_interval(secs => ${windowSec}) THEN now() ELSE "RateLimit"."windowStart" END
    RETURNING "count", "windowStart"`;
  const r = rows[0];
  const count = Number(r.count);
  const retryAfterSec = Math.max(1, Math.ceil((r.windowStart.getTime() + windowSec * 1000 - Date.now()) / 1000));
  return { ok: count <= limit, count, retryAfterSec };
}

/** Scan endpoints: per staff user (shared by all of that user's tablets; the device id is client-controlled so it is not part of the key). */
export const SCAN_LIMIT = { limit: 120, windowSec: 60 };
