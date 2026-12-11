import "server-only";
import { createHash, createPrivateKey, createPublicKey, sign as edSign } from "node:crypto";
import { prisma, serializableTx } from "./db";
import { logActivity } from "./activity";
import { env } from "./env";
import type { SessionUser } from "./roles";
import { resolveScan, type ResolveOutcome } from "./scan";
import { dateToDb, dbToDate, jmDateString } from "./time";
import { qrPayload, sha256Hex, verifyScan } from "./tokens";
import { PASS_NAMES } from "./passes";

/**
 * Check an account in at the gate. Atomic: only flips pending -> checked_in once, so two tablets
 * (or an offline queue replay) can never double check-in.
 */
export async function checkInAccount(opts: {
  accountId: string;
  staff: SessionUser;
  deviceId?: string | null;
  at?: Date;
  offline?: boolean;
  clientEventId?: string | null;
}): Promise<{ ok: true; checkedInAt: Date } | { ok: false; reason: "already_checked_in" | "wrong_date" | "not_confirmed" | "duplicate_event"; checkedInAt?: Date | null }> {
  const now = new Date();
  const at = opts.at && opts.at.getTime() < now.getTime() ? opts.at : now; // never accept a future timestamp
  return serializableTx(async (tx) => {
    if (opts.clientEventId) {
      const dup = await tx.activityLog.findUnique({ where: { idempotencyKey: `gate:${opts.clientEventId}` } });
      if (dup) return { ok: false as const, reason: "duplicate_event" as const };
    }
    const acct = await tx.account.findUniqueOrThrow({ where: { id: opts.accountId }, include: { booking: true } });
    if (acct.booking.status !== "confirmed") return { ok: false as const, reason: "not_confirmed" as const };
    // The check-in moment must fall on the visit date (Jamaica time). Offline events carry the tablet's time.
    if (jmDateString(at) !== dbToDate(acct.visitDate) || jmDateString() < dbToDate(acct.visitDate)) {
      return { ok: false as const, reason: "wrong_date" as const };
    }
    const upd = await tx.account.updateMany({
      where: { id: acct.id, status: "pending" },
      data: { status: "checked_in", checkedInAt: at, checkedInById: opts.staff.id },
    });
    if (upd.count === 0) return { ok: false as const, reason: "already_checked_in" as const, checkedInAt: acct.checkedInAt };
    await logActivity(tx, {
      action: "check_in",
      staffId: opts.staff.id,
      accountId: acct.id,
      bookingId: acct.bookingId,
      deviceId: opts.deviceId,
      details: { offline: !!opts.offline, headcount: acct.booking.headcount, passType: acct.booking.passType, at: at.toISOString() },
      idempotencyKey: opts.clientEventId ? `gate:${opts.clientEventId}` : null,
    });
    return { ok: true as const, checkedInAt: at };
  });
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
  headcount: number;
  status: "pending" | "checked_in";
};

export type GateManifest = { v: 2; date: string; issuedAt: string; entries: ManifestEntry[] };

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

export async function buildGateManifest(): Promise<{ manifest: GateManifest; body: string; signature: string; publicKey: string }> {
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
      headcount: a.booking.headcount,
      status: a.status as "pending" | "checked_in",
    };
    entries.push({ k: sha256Hex(qrPayload(a.token)), t: "qr", ...base });
    for (const w of a.wristbands) entries.push({ k: w.codeHash, t: "wb", ...base });
  }
  const manifest: GateManifest = { v: 2, date, issuedAt: new Date().toISOString(), entries };
  const body = JSON.stringify(manifest);
  const signature = edSign(null, Buffer.from(body), manifestKeys().privateKey).toString("base64url");
  return { manifest, body, signature, publicKey: manifestPublicKey() };
}
