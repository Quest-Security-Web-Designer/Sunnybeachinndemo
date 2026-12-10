import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { prisma } from "@/lib/db";
import { allProviders } from "@/lib/payments/registry";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const int = (label: string, min: number, max: number) =>
  z.number({ error: `${label}: enter a number.` }).int(`${label} must be a whole number.`).min(min, `${label} must be at least ${min.toLocaleString("en-JM")}.`).max(max, `${label} must be at most ${max.toLocaleString("en-JM")}.`);

const Body = z
  .object({
    familyPassPriceJmd: int("Family Pass price", 1, 1_000_000),
    familyPassCredits: int("Family Pass credits", 0, 1_000_000),
    dayPassPriceJmd: int("Single Day Pass price", 1, 1_000_000),
    dayPassCredits: int("Single Day Pass credits", 0, 1_000_000),
    beachAdultPriceJmd: int("Beach Entry (12+) price", 1, 100_000),
    beachChildPriceJmd: int("Beach Entry (under 12) price", 0, 100_000),
    dailyCapacity: int("Daily capacity", 1, 5_000),
    creditExpiryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Credit expiry time must be HH:mm (24-hour)."),
    usdToJmdRate: int("USD to JMD rate", 50, 1_000),
    enabledProviders: z.array(z.string().max(32)).max(10),
    holdMinutes: int("Hold minutes", 5, 120),
    bookingWindowDays: int("Booking window", 7, 366),
  })
  .strict();

const FIELDS = [
  "familyPassPriceJmd",
  "familyPassCredits",
  "dayPassPriceJmd",
  "dayPassCredits",
  "beachAdultPriceJmd",
  "beachChildPriceJmd",
  "dailyCapacity",
  "creditExpiryTime",
  "usdToJmdRate",
  "enabledProviders",
  "holdMinutes",
  "bookingWindowDays",
] as const;

/** super_admin ONLY: prices, credits, capacity, expiry time, exchange rate, payment providers. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const user = await requireUser(["super_admin"]);
  const b = await parseJson(req, Body);
  const known = new Set(allProviders().map((p) => p.id as string));
  const providers = [...new Set(b.enabledProviders)];
  if (providers.some((p) => !known.has(p))) throw new HttpError(400, "Unknown payment provider.");
  if (providers.length === 0) throw new HttpError(400, "Keep at least one online payment provider enabled, or nobody can buy a pass.");
  const next = { ...b, enabledProviders: providers.sort() };

  const out = await prisma.$transaction(async (tx) => {
    const before = await getSettings(tx);
    const changesBefore: Record<string, unknown> = {};
    const changesAfter: Record<string, unknown> = {};
    for (const k of FIELDS) {
      const a = JSON.stringify(k === "enabledProviders" ? [...before.enabledProviders].sort() : before[k]);
      if (a !== JSON.stringify(next[k])) {
        changesBefore[k] = before[k];
        changesAfter[k] = next[k];
      }
    }
    if (Object.keys(changesAfter).length === 0) return { changed: false };
    await tx.settings.update({ where: { id: 1 }, data: { ...next, updatedById: user.id } });
    await logActivity(tx, { action: "settings_update", staffId: user.id, details: { before: changesBefore, after: changesAfter } as Prisma.InputJsonValue });
    return { changed: true, fields: Object.keys(changesAfter) };
  });
  return Response.json({ ok: true, ...out });
});
