import "server-only";
import { createHash, createHmac, createPrivateKey, createPublicKey, sign as edSign, timingSafeEqual } from "node:crypto";
import { Prisma, type PassType } from "@prisma/client";
import { prisma, serializableTx } from "./db";
import { logActivity } from "./activity";
import { env } from "./env";
import type { SessionUser } from "./roles";
import { resolveScan, type ResolveOutcome } from "./scan";
import { dateToDb, dbToDate, jmDateString } from "./time";
import { qrPayload, sha256Hex, verifyScan } from "./tokens";
import { PASS_NAMES } from "./passes";

export type CheckInReason = "already_checked_in" | "too_many" | "bad_count" | "wrong_date" | "not_confirmed" | "duplicate_event";

export type CheckInResult =
  | {
      ok: true;
      checkedInAt: Date;
      /** People admitted by THIS call. */
      admitted: number;
      /** People admitted on this booking so far (including this call). */
      admittedTotal: number;
      headcount: number;
      /** Offline sync only: people the tablet let in beyond what was left on the pass (double admit). */
      overflow: number;
    }
  | { ok: false; reason: CheckInReason; checkedInAt?: Date | null; admittedTotal?: number; headcount?: number };

/**
 * Admit people at the gate. Check-in can be partial: `count` people enter now (default: everyone not yet in).
 * The first admit flips the account pending -> checked_in. Serializable, and the update is conditional on the
 * admitted count it read, so concurrent admits (two tablets, offline replays) can never exceed the headcount.
 * Online, asking for more than are left is refused (`too_many`). Offline events are history (the people are
 * already inside): they admit what is left and report the rest as `overflow`.
 */
export async function checkInAccount(opts: {
  accountId: string;
  staff: SessionUser;
  deviceId?: string | null;
  at?: Date;
  offline?: boolean;
  clientEventId?: string | null;
  count?: number | null;
  /** Extra audit fields recorded first in the activity details (offline sync: claimed vs received time, late-sync flag). */
  audit?: Record<string, string | number | boolean>;
}): Promise<CheckInResult> {
  const now = new Date();
  const at = opts.at && opts.at.getTime() < now.getTime() ? opts.at : now; // never accept a future timestamp
  return serializableTx(async (tx): Promise<CheckInResult> => {
    if (opts.clientEventId) {
      const dup = await tx.activityLog.findUnique({ where: { idempotencyKey: `gate:${opts.clientEventId}` } });
      if (dup) return { ok: false, reason: "duplicate_event" };
    }
    const acct = await tx.account.findUniqueOrThrow({ where: { id: opts.accountId }, include: { booking: true } });
    if (acct.booking.status !== "confirmed") return { ok: false, reason: "not_confirmed" };
    // The check-in moment must fall on the visit date (Jamaica time). Offline events carry the tablet's time.
    if (acct.status === "expired" || jmDateString(at) !== dbToDate(acct.visitDate) || jmDateString() < dbToDate(acct.visitDate)) {
      return { ok: false, reason: "wrong_date" };
    }
    const headcount = acct.booking.headcount;
    const before = acct.status === "pending" ? 0 : acct.admittedCount;
    const remaining = headcount - before;
    const info = { checkedInAt: acct.checkedInAt, admittedTotal: before, headcount };
    if (remaining <= 0) return { ok: false, reason: "already_checked_in", ...info };
    const want = opts.count ?? remaining;
    if (!Number.isInteger(want) || want < 1 || want > 100) return { ok: false, reason: "bad_count", ...info };
    if (want > remaining && !opts.offline) return { ok: false, reason: "too_many", ...info };
    const admitted = Math.min(want, remaining);
    const overflow = want - admitted;
    const upd = await tx.account.updateMany({
      where: { id: acct.id, status: acct.status, admittedCount: acct.admittedCount },
      data: {
        status: "checked_in",
        admittedCount: before + admitted,
        ...(acct.status === "pending" ? { checkedInAt: at, checkedInById: opts.staff.id } : {}),
      },
    });
    if (upd.count === 0) return { ok: false, reason: "already_checked_in", ...info };
    const checkedInAt = acct.status === "pending" ? at : (acct.checkedInAt ?? at);
    await logActivity(tx, {
      action: "check_in",
      staffId: opts.staff.id,
      accountId: acct.id,
      bookingId: acct.bookingId,
      deviceId: opts.deviceId,
      details: {
        ...opts.audit,
        offline: !!opts.offline,
        headcount,
        admitted,
        admittedTotal: before + admitted,
        partial: before + admitted < headcount,
        additional: before > 0,
        ...(overflow ? { overflow } : {}),
        passType: acct.booking.passType,
        at: at.toISOString(),
      },
      idempotencyKey: opts.clientEventId ? `gate:${opts.clientEventId}` : null,
    });
    return { ok: true, checkedInAt, admitted, admittedTotal: before + admitted, headcount, overflow };
  });
}

/**
 * An offline tablet admitted people the pass no longer covered (another tablet, or an online check-in, got there
 * first). Recorded once per offline event as `offline_double_admit`; the admin board shows it until acknowledged.
 */
export async function recordOfflineDoubleAdmit(opts: {
  accountId: string;
  clientEventId: string;
  extra: number;
  staff: SessionUser;
  deviceId?: string | null;
  at: Date;
}) {
  const acct = await prisma.account.findUnique({ where: { id: opts.accountId }, include: { booking: true } });
  if (!acct) return null;
  // The other admit(s): the earlier check-in entries for this account (online or another tablet's sync).
  const earlier = await prisma.activityLog.findMany({
    where: { action: "check_in", accountId: acct.id, NOT: { idempotencyKey: `gate:${opts.clientEventId}` } },
    orderBy: { createdAt: "asc" },
    select: { deviceId: true, staff: { select: { name: true } }, details: true },
  });
  const tablets = [...new Set([...earlier.map((e) => e.deviceId ?? "unknown"), opts.deviceId ?? "unknown"])];
  try {
    return await prisma.activityLog.create({
      data: {
        action: "offline_double_admit",
        staffId: opts.staff.id,
        accountId: acct.id,
        bookingId: acct.bookingId,
        deviceId: opts.deviceId ?? null,
        details: {
          ref: acct.booking.ref,
          name: acct.booking.customerName,
          headcount: acct.booking.headcount,
          extra: opts.extra,
          tablets,
          earlierBy: [...new Set(earlier.map((e) => e.staff?.name).filter(Boolean))] as string[],
          offlineAt: opts.at.toISOString(),
        },
        idempotencyKey: `double:${opts.clientEventId}`,
      },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return null; // already recorded
    throw e;
  }
}

export type DoubleAdmitAlert = { id: string; at: Date; ref: string; name: string; headcount: number; extra: number; tablets: string[]; bookingId: string | null };

/** Unacknowledged offline double admits (last 7 days), newest first. */
export async function openDoubleAdmitAlerts(): Promise<DoubleAdmitAlert[]> {
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [alerts, acks] = await Promise.all([
    prisma.activityLog.findMany({ where: { action: "offline_double_admit", createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.activityLog.findMany({ where: { action: "offline_double_admit_ack", createdAt: { gte: since } }, select: { details: true } }),
  ]);
  const acked = new Set(acks.map((a) => (a.details as { alertId?: string } | null)?.alertId).filter(Boolean));
  return alerts
    .filter((a) => !acked.has(a.id))
    .map((a) => {
      const d = (a.details ?? {}) as { ref?: string; name?: string; headcount?: number; extra?: number; tablets?: string[] };
      return { id: a.id, at: a.createdAt, ref: d.ref ?? "?", name: d.name ?? "Guest", headcount: d.headcount ?? 0, extra: d.extra ?? 0, tablets: d.tablets ?? [], bookingId: a.bookingId };
    });
}

export async function acknowledgeDoubleAdmit(alertId: string, staff: SessionUser) {
  const alert = await prisma.activityLog.findUnique({ where: { id: alertId } });
  if (!alert || alert.action !== "offline_double_admit") return false;
  try {
    await prisma.activityLog.create({
      data: { action: "offline_double_admit_ack", staffId: staff.id, accountId: alert.accountId, bookingId: alert.bookingId, details: { alertId }, idempotencyKey: `ack:${alertId}` },
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
  }
  return true;
}

/** Link a pre-printed wristband to a checked-in account (max one band per person on the booking). */
export async function linkWristband(opts: {
  accountId: string;
  rawBand: string;
  label?: string | null;
  staff: SessionUser;
  deviceId?: string | null;
  ip?: string | null;
}): Promise<{ ok: true; wristbandId: string } | { ok: false; error: string }> {
  const v = verifyScan(opts.rawBand);
  await prisma.scanLog.create({
    data: {
      action: "link_wristband",
      kind: v.kind,
      result: v.ok ? "ok" : v.result,
      codePrefix: v.ok ? v.payload.slice(0, 10) : v.prefix,
      accountId: opts.accountId,
      staffId: opts.staff.id,
      deviceId: opts.deviceId ?? null,
      location: "gate",
      ip: opts.ip ?? null,
    },
  });
  if (!v.ok || v.kind !== "wristband") return { ok: false, error: "That is not a valid Sunny Beach Inn wristband." };
  return serializableTx(async (tx) => {
    const acct = await tx.account.findUniqueOrThrow({ where: { id: opts.accountId }, include: { booking: true, wristbands: true } });
    if (acct.status !== "checked_in") return { ok: false as const, error: "Check the guest in before linking wristbands." };
    if (dbToDate(acct.visitDate) !== jmDateString()) return { ok: false as const, error: "Wristbands can only be linked on the visit date." };
    const band = await tx.wristband.findUnique({ where: { code: v.code } });
    if (!band) return { ok: false as const, error: "Wristband not found. Is it one of ours?" };
    if (!band.active) return { ok: false as const, error: "That wristband has been deactivated." };
    if (band.accountId === acct.id) return { ok: false as const, error: "That wristband is already linked to this guest." };
    if (band.accountId) return { ok: false as const, error: "That wristband is already linked to another guest." };
    const activeBands = acct.wristbands.filter((w) => w.active).length;
    if (activeBands >= acct.booking.headcount) {
      return { ok: false as const, error: `This booking is for ${acct.booking.headcount} ${acct.booking.headcount === 1 ? "person" : "people"}; all wristbands are linked. Deactivate a lost band first.` };
    }
    const upd = await tx.wristband.updateMany({
      where: { id: band.id, accountId: null, active: true },
      data: { accountId: acct.id, label: opts.label?.slice(0, 40) || `Member ${activeBands + 1}`, linkedAt: new Date(), linkedById: opts.staff.id },
    });
    if (upd.count === 0) return { ok: false as const, error: "That wristband was just linked elsewhere." };
    await logActivity(tx, {
      action: "wristband_link",
      staffId: opts.staff.id,
      accountId: acct.id,
      bookingId: acct.bookingId,
      deviceId: opts.deviceId,
      details: { wristbandId: band.id, codeTail: band.code.slice(5, 9) },
    });
    return { ok: true as const, wristbandId: band.id };
  });
}

/** Deactivate a lost wristband. It can never be re-activated (issue a new band instead). */
export async function deactivateWristband(opts: { wristbandId: string; staff: SessionUser; deviceId?: string | null }) {
  return prisma.$transaction(async (tx) => {
    const band = await tx.wristband.findUniqueOrThrow({ where: { id: opts.wristbandId } });
    if (!band.active) return { ok: false as const, error: "Already deactivated." };
    await tx.wristband.update({ where: { id: band.id }, data: { active: false, deactivatedAt: new Date(), deactivatedById: opts.staff.id } });
    await logActivity(tx, {
      action: "wristband_deactivate",
      staffId: opts.staff.id,
      accountId: band.accountId,
      deviceId: opts.deviceId,
      details: { wristbandId: band.id, codeTail: band.code.slice(5, 9) },
    });
    return { ok: true as const };
  });
}

/** Gate lookup by scanned code (online). */
export function gateLookup(raw: string, ctx: { staff: SessionUser; deviceId?: string | null; ip?: string | null }): Promise<ResolveOutcome> {
  return resolveScan(raw, { action: "gate_lookup", staffId: ctx.staff.id, deviceId: ctx.deviceId, location: "gate", ip: ctx.ip });
}

// ---------------------------------------------------------------------------------------------
// Offline manifest: the gate tablet caches today's valid codes so check-in keeps working if the
// internet drops. Entries hold only sha256 hashes of the FULL signed codes (QR "SBI1.<token>.<sig>",
// wristband "SBW1.<id>.<sig>"), never the codes themselves, so a code with a tampered signature never matches.
// The manifest is signed with Ed25519 (key derived from QR_SIGNING_SECRET); the tablet verifies
// the signature with the public key before trusting a cached copy.
// ---------------------------------------------------------------------------------------------

export type ManifestEntry = {
  k: string; // sha256 hex of the full signed QR payload or full wristband code
  t: "qr" | "wb";
  accountId: string;
  ref: string;
  name: string;
  pass: string;
  passType: PassType;
  headcount: number;
  /** Age split as booked (Beach Entry), so the gate can challenge a party offline the same way as online. */
  adults: number;
  children: number;
  status: "pending" | "checked_in";
  /** People already admitted (partial check-in). */
  admitted: number;
};

export type GateManifest = { v: 2; date: string; issuedAt: string; entries: ManifestEntry[] };

/**
 * Server MAC over a manifest's issuedAt. The tablet stores it with the manifest and sends it back with each
 * offline check-in, so the server can trust "this admit happened after the list issued at X" without the whole body.
 */
export function manifestIssuedStamp(issuedAt: string): string {
  return createHmac("sha256", env.qrSecret).update(`gate-manifest-issued:${issuedAt}`).digest().subarray(0, 18).toString("base64url");
}

function verifiedIssuedAt(issuedAt: string | undefined, stamp: string | undefined): Date | null {
  if (!issuedAt || !stamp) return null;
  const want = Buffer.from(manifestIssuedStamp(issuedAt));
  const got = Buffer.from(stamp);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const d = new Date(issuedAt);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Clock-skew allowance before the manifest's issue time. */
export const OFFLINE_SKEW_MS = 10 * 60_000;
/** Without a verified manifest stamp, offline events older than this are not trusted. */
export const OFFLINE_MAX_AGE_MS = 24 * 60 * 60_000;
/** A sync this long after the tablet's admit time is flagged in Activity (still recorded). */
export const LATE_SYNC_FLAG_MS = 3 * 60 * 60_000;

/**
 * Vet the tablet-supplied time of an offline admit. An admit can't predate the manifest the tablet used
 * (minus clock skew) or, without a verified manifest stamp, be more than 24h old. A backdated time is NOT
 * trusted: the check-in is recorded at the manifest's issue time (or the receive time) and flagged
 * "LATE SYNC" with the claimed and received times, so the owner sees it in Activity.
 */
export function vetOfflineTime(
  claimed: Date,
  o: { manifestIssuedAt?: string; manifestStamp?: string; now?: Date },
): { at: Date; backdated: boolean; audit: Record<string, string | number | boolean> } {
  const now = o.now ?? new Date();
  const issued = verifiedIssuedAt(o.manifestIssuedAt, o.manifestStamp);
  const floor = issued ? issued.getTime() - OFFLINE_SKEW_MS : now.getTime() - OFFLINE_MAX_AGE_MS;
  const audit: Record<string, string | number | boolean> = {};
  let at = claimed;
  let backdated = false;
  if (claimed.getTime() < floor) {
    backdated = true;
    at = issued ?? now;
    const mins = Math.round(((issued ?? now).getTime() - claimed.getTime()) / 60_000);
    audit.lateSync = issued
      ? `LATE SYNC: tablet time ${mins} min before its offline list was issued; recorded at list time`
      : `LATE SYNC: tablet time ${mins} min before receipt with no verified offline list; recorded at receive time`;
  } else if (now.getTime() - claimed.getTime() > LATE_SYNC_FLAG_MS) {
    audit.lateSync = `LATE SYNC: received ${Math.round((now.getTime() - claimed.getTime()) / 60_000)} min after the admit`;
  }
  audit.claimedAt = claimed.toISOString();
  audit.receivedAt = now.toISOString();
  if (issued) audit.listIssuedAt = issued.toISOString();
  else audit.listUnverified = true;
  return { at, backdated, audit };
}

function manifestKeys() {
  const seed = createHash("sha256").update(`manifest-ed25519:${env.qrSecret}`).digest();
  // PKCS#8 DER prefix for an Ed25519 private key with a 32-byte seed.
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  const publicKey = createPublicKey(privateKey);
  return { privateKey, publicKey };
}

/** Public key (raw 32 bytes, base64url) for the browser to verify manifests. */
export function manifestPublicKey(): string {
  const jwk = manifestKeys().publicKey.export({ format: "jwk" }) as { x: string };
  return jwk.x;
}

export async function buildGateManifest(): Promise<{ manifest: GateManifest; body: string; signature: string; publicKey: string; issuedStamp: string }> {
  const date = jmDateString();
  const accounts = await prisma.account.findMany({
    where: { visitDate: dateToDb(date), status: { in: ["pending", "checked_in"] }, booking: { status: "confirmed" } },
    include: { booking: true, wristbands: { where: { active: true } } },
  });
  const entries: ManifestEntry[] = [];
  for (const a of accounts) {
    const base = {
      accountId: a.id,
      ref: a.booking.ref,
      name: a.booking.customerName,
      pass: PASS_NAMES[a.booking.passType],
      passType: a.booking.passType,
      headcount: a.booking.headcount,
      adults: a.booking.adults,
      children: a.booking.children,
      status: a.status as "pending" | "checked_in",
      admitted: a.status === "checked_in" ? a.admittedCount : 0,
    };
    entries.push({ k: sha256Hex(qrPayload(a.token)), t: "qr", ...base });
    for (const w of a.wristbands) entries.push({ k: w.codeHash, t: "wb", ...base });
  }
  const manifest: GateManifest = { v: 2, date, issuedAt: new Date().toISOString(), entries };
  const body = JSON.stringify(manifest);
  const signature = edSign(null, Buffer.from(body), manifestKeys().privateKey).toString("base64url");
  return { manifest, body, signature, publicKey: manifestPublicKey(), issuedStamp: manifestIssuedStamp(manifest.issuedAt) };
}
