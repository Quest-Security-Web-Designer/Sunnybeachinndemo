import "server-only";
import type { AccountStatus, PassType } from "@prisma/client";
import { prisma } from "./db";
import { getBalance } from "./ledger";
import { rateLimit, SCAN_LIMIT } from "./ratelimit";
import { getSettings } from "./settings";
import { creditExpiryInstant, dbToDate, formatJmDate, jmDateString } from "./time";
import { verifyScan } from "./tokens";

export type ScanAction = "gate_lookup" | "check_in" | "pos_lookup" | "charge" | "top_up" | "link_wristband" | "public_view";

export type ScanResult =
  | "ok"
  | "bad_format"
  | "bad_signature"
  | "not_found"
  | "unlinked"
  | "not_yet_valid"
  | "expired"
  | "cancelled"
  | "not_checked_in"
  | "already_checked_in"
  | "deactivated"
  | "rate_limited"
  | "insufficient_funds"
  | "credits_expired";

export const SCAN_MESSAGES: Record<ScanResult, string> = {
  ok: "Valid",
  bad_format: "Not a Sunny Beach Inn code.",
  bad_signature: "Invalid or forged code.",
  not_found: "Code not recognised.",
  unlinked: "This wristband is not linked to a booking.",
  not_yet_valid: "Not valid yet.",
  expired: "Expired.",
  cancelled: "Booking cancelled.",
  not_checked_in: "Not checked in at the gate yet.",
  already_checked_in: "Already checked in.",
  deactivated: "This wristband has been deactivated.",
  rate_limited: "Too many scans. Wait a moment.",
  insufficient_funds: "Not enough credits.",
  credits_expired: "Credits have expired for today.",
};

export type ScanContext = {
  action: ScanAction;
  staffId?: string | null;
  deviceId?: string | null;
  outletId?: string | null;
  location?: string | null;
  ip?: string | null;
};

export type AccountSummary = {
  accountId: string;
  bookingId: string;
  bookingRef: string;
  name: string;
  passType: PassType;
  headcount: number;
  adults: number;
  children: number;
  visitDate: string;
  status: AccountStatus;
  checkedInAt: string | null;
  /** People admitted through the gate so far (check-in can be partial). */
  admittedCount: number;
  balance: number;
  creditsExpireAt: string;
  creditsExpired: boolean;
  via: "qr" | "wristband";
  wristbandId: string | null;
  wristbands: { id: string; label: string | null; active: boolean; codeTail: string }[];
};

export type ResolveOutcome =
  | { ok: true; result: "ok"; account: AccountSummary }
  | { ok: false; result: ScanResult; message: string; account?: AccountSummary; validFrom?: string };

async function log(ctx: ScanContext, kind: string, result: ScanResult, prefix: string | null, accountId: string | null) {
  await prisma.scanLog.create({
    data: {
      action: ctx.action,
      kind,
      result,
      codePrefix: prefix,
      accountId,
      staffId: ctx.staffId ?? null,
      deviceId: ctx.deviceId ?? null,
      outletId: ctx.outletId ?? null,
      location: ctx.location ?? null,
      ip: ctx.ip ?? null,
    },
  });
}

/**
 * Resolve ANY scanned code (booking QR or wristband) to an account and evaluate its state for `ctx.action`.
 * - Verifies the HMAC, looks everything up in the DB (the code itself carries no data).
 * - Rate-limits per staff user (or per IP for public views).
 * - Logs every attempt, valid or not.
 *
 * Rules:
 *  - booking not confirmed      -> cancelled
 *  - after the visit date       -> expired
 *  - before the visit date      -> not_yet_valid
 *  - wristband deactivated      -> deactivated
 *  - spending actions (charge/top_up/pos_lookup) additionally require status checked_in
 *  - check_in requires status pending (else already_checked_in)
 * Spending actions return ok with creditsExpired=true after the expiry time (or once the account has an expiry
 * ledger entry); callers must block charges/top-ups then.
 */
export async function resolveScan(raw: string, ctx: ScanContext): Promise<ResolveOutcome> {
  const rlKey = ctx.staffId ? `scan:${ctx.staffId}` : `scan-ip:${ctx.ip ?? "unknown"}`; // never key on the client-supplied device id
  const rl = await rateLimit(rlKey, ctx.staffId ? SCAN_LIMIT.limit : 20, SCAN_LIMIT.windowSec);
  if (!rl.ok) {
    await log(ctx, "unknown", "rate_limited", null, null);
    return { ok: false, result: "rate_limited", message: SCAN_MESSAGES.rate_limited };
  }

  const v = verifyScan(raw);
  if (!v.ok) {
    await log(ctx, v.kind, v.result, v.prefix, null);
    return { ok: false, result: v.result, message: SCAN_MESSAGES[v.result] };
  }

  let accountId: string | null = null;
  let wristband: { id: string; active: boolean; accountId: string | null } | null = null;
  if (v.kind === "qr") {
    const a = await prisma.account.findUnique({ where: { token: v.token }, select: { id: true } });
    accountId = a?.id ?? null;
  } else {
    wristband = await prisma.wristband.findUnique({ where: { code: v.code }, select: { id: true, active: true, accountId: true } });
    if (wristband && !wristband.active) {
      await log(ctx, "wristband", "deactivated", v.payload.slice(0, 10), wristband.accountId);
      return { ok: false, result: "deactivated", message: SCAN_MESSAGES.deactivated };
    }
    if (wristband && !wristband.accountId) {
      await log(ctx, "wristband", "unlinked", v.payload.slice(0, 10), null);
      return { ok: false, result: "unlinked", message: SCAN_MESSAGES.unlinked };
    }
    accountId = wristband?.accountId ?? null;
  }
  if (!accountId) {
    await log(ctx, v.kind, "not_found", v.payload.slice(0, 10), null);
    return { ok: false, result: "not_found", message: SCAN_MESSAGES.not_found };
  }

  const summary = await accountSummary(accountId, v.kind, wristband?.id ?? null);
  const today = jmDateString();
  let result: ScanResult = "ok";
  // Cancelled first, so a cancelled future booking never reads as "valid from <date>".
  if (!(await prisma.booking.count({ where: { id: summary.bookingId, status: "confirmed" } }))) result = "cancelled";
  else if (summary.status === "expired" || today > summary.visitDate) result = "expired";
  else if (today < summary.visitDate) result = "not_yet_valid";
  else if (ctx.action === "check_in" && summary.status === "checked_in") result = "already_checked_in";
  else if ((ctx.action === "charge" || ctx.action === "top_up" || ctx.action === "pos_lookup") && summary.status !== "checked_in") result = "not_checked_in";
  else if (ctx.action === "link_wristband" && summary.status !== "checked_in") result = "not_checked_in";

  await log(ctx, v.kind, result, v.payload.slice(0, 10), accountId);
  if (result === "ok") return { ok: true, result, account: summary };
  const message =
    result === "not_yet_valid"
      ? `This QR code is not valid until ${formatJmDate(summary.visitDate)}.`
      : result === "expired"
        ? `This code has expired. It was valid on ${formatJmDate(summary.visitDate)}.`
        : SCAN_MESSAGES[result];
  return { ok: false, result, message, account: summary, validFrom: result === "not_yet_valid" ? summary.visitDate : undefined };
}

export async function accountSummary(accountId: string, via: "qr" | "wristband" = "qr", wristbandId: string | null = null): Promise<AccountSummary> {
  const [a, settings, balance, expiryEntries] = await Promise.all([
    prisma.account.findUniqueOrThrow({
      where: { id: accountId },
      include: { booking: true, wristbands: { orderBy: { linkedAt: "asc" } } },
    }),
    getSettings(),
    getBalance(accountId),
    prisma.ledgerEntry.count({ where: { accountId, type: "expiry" } }),
  ]);
  const visitDate = dbToDate(a.visitDate);
  const expAt = creditExpiryInstant(visitDate, settings.creditExpiryTime);
  return {
    accountId: a.id,
    bookingId: a.bookingId,
    bookingRef: a.booking.ref,
    name: a.booking.customerName,
    passType: a.booking.passType,
    headcount: a.booking.headcount,
    adults: a.booking.adults,
    children: a.booking.children,
    visitDate,
    status: a.status,
    checkedInAt: a.checkedInAt?.toISOString() ?? null,
    admittedCount: a.status === "pending" ? 0 : a.admittedCount,
    balance,
    creditsExpireAt: expAt.toISOString(),
    // An expiry entry (e.g. the demo "run expiry now") closes credits for the rest of the visit, like 5 PM does.
    creditsExpired: Date.now() >= expAt.getTime() || expiryEntries > 0,
    via,
    wristbandId,
    wristbands: a.wristbands.map((w) => ({ id: w.id, label: w.label, active: w.active, codeTail: w.code.slice(5, 9) })),
  };
}
