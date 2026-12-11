"use client";

/**
 * Gate tablet offline store (localStorage). Holds:
 *  - the last signed manifest of today's codes (hashes only),
 *  - the queue of check-ins made while offline (synced later, idempotent by clientEventId),
 *  - local check-in marks per accountId so this tablet never checks the same guest in twice offline.
 */
import type { GateManifest, ManifestEntry } from "@/lib/gate";
import { jmDateString } from "@/lib/time";
import { offlineKeySource, parseScanShape, sha256Hex } from "@/lib/tokens-shared";

export type { GateManifest, ManifestEntry };

/** issuedStamp: server MAC over the manifest's issuedAt, sent back with offline admits (older caches lack it). */
export type StoredManifest = { body: string; signature: string; publicKey: string; fetchedAt: string; issuedStamp?: string };
export type LoadedManifest = StoredManifest & { manifest: GateManifest; sigCheck: "verified" | "unavailable"; index: Map<string, ManifestEntry> };
/** staffId: who admitted the guest offline (the check-in is recorded against them, not whoever syncs). */
export type QueuedCheckIn = {
  clientEventId: string;
  staffId?: string;
  accountId: string;
  at: string;
  name: string;
  ref: string;
  count?: number;
  /** The offline list in use when admitted: lets the server bound how far back `at` can be. */
  manifestIssuedAt?: string;
  manifestStamp?: string;
};
/**
 * This tablet's own admits per account. queued = some are waiting to sync; count = people admitted offline and
 * not yet synced (older marks have no count: the whole party).
 */
export type LocalMark = { at: string; date: string; queued: boolean; count?: number };
/**
 * What this tablet learned from the server since the manifest was fetched (online check-ins, lookups, wristband
 * links), so a connection drop right after never shows a stale "valid" or "not in today's list".
 */
export type LocalKnown = { date: string; accounts: Record<string, { admitted: number; checkedInAt: string | null }>; bands: Record<string, string> };

const K_MANIFEST = "sbi_gate_manifest_v1";
const K_QUEUE = "sbi_gate_queue_v1";
const K_MARKS = "sbi_gate_marks_v1";
const K_SIM = "sbi_gate_sim_offline";
const K_KNOWN = "sbi_gate_known_v1";

function read<T>(key: string, fallback: T): T {
  try {
    const s = localStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full / private mode: nothing else we can do */
  }
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Verify a manifest against the public key pinned in the page (not the key that came with it).
 * Returns "verified", "unavailable" (browser lacks Ed25519 in WebCrypto) or throws on a bad signature.
 */
export async function verifyManifest(m: StoredManifest, pinnedKey: string): Promise<"verified" | "unavailable"> {
  if (m.publicKey !== pinnedKey) throw new Error("Manifest signed with an unknown key.");
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey("raw", b64urlToBytes(pinnedKey), { name: "Ed25519" }, false, ["verify"]);
  } catch {
    return "unavailable";
  }
  const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, b64urlToBytes(m.signature), new TextEncoder().encode(m.body));
  if (!ok) throw new Error("Manifest signature is invalid.");
  return "verified";
}

export async function loadManifest(m: StoredManifest, pinnedKey: string): Promise<LoadedManifest> {
  const sigCheck = await verifyManifest(m, pinnedKey);
  const manifest = JSON.parse(m.body) as GateManifest;
  if (manifest.v !== 2 || !Array.isArray(manifest.entries)) throw new Error("Unknown manifest format.");
  const index = new Map(manifest.entries.map((e) => [e.k, e]));
  return { ...m, manifest, sigCheck, index };
}

export function getStoredManifest(): StoredManifest | null {
  return read<StoredManifest | null>(K_MANIFEST, null);
}
export function storeManifest(m: StoredManifest) {
  write(K_MANIFEST, m);
}

export function getQueue(): QueuedCheckIn[] {
  return read<QueuedCheckIn[]>(K_QUEUE, []);
}
export function setQueue(q: QueuedCheckIn[]) {
  write(K_QUEUE, q);
}

/** Local check-in marks, pruned to today (Jamaica). */
export function getMarks(): Record<string, LocalMark> {
  const all = read<Record<string, LocalMark>>(K_MARKS, {});
  const today = jmDateString();
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v.date === today));
}
export function setMarks(m: Record<string, LocalMark>) {
  write(K_MARKS, m);
}

export function getKnown(): LocalKnown {
  const k = read<LocalKnown | null>(K_KNOWN, null);
  const today = jmDateString();
  return k && k.date === today ? k : { date: today, accounts: {}, bands: {} };
}

/** Remember the server's admitted count for an account (never lowers it). */
export function noteAccount(accountId: string, admitted: number, checkedInAt: string | null) {
  const k = getKnown();
  const cur = k.accounts[accountId];
  k.accounts[accountId] = { admitted: Math.max(admitted, cur?.admitted ?? 0), checkedInAt: checkedInAt ?? cur?.checkedInAt ?? null };
  write(K_KNOWN, k);
  return k;
}

/** Remember a wristband linked on this tablet, keyed like the manifest (sha256 of the full code). */
export async function noteBand(raw: string, accountId: string) {
  const src = offlineKeySource(parseScanShape(raw));
  if (!src) return getKnown();
  const hash = await sha256Hex(src);
  const k = getKnown();
  k.bands[hash] = accountId;
  write(K_KNOWN, k);
  return k;
}

/** Admitted / remaining for a manifest entry, combining the manifest, what we learned online, and this tablet's queued admits. */
export function effectiveAdmits(entry: ManifestEntry, known: LocalKnown, mark?: LocalMark) {
  const fromManifest = typeof entry.admitted === "number" ? entry.admitted : entry.status === "checked_in" ? entry.headcount : 0;
  const server = Math.max(fromManifest, known.accounts[entry.accountId]?.admitted ?? 0);
  const local = mark?.queued ? (mark.count ?? entry.headcount) : 0;
  const admitted = Math.min(entry.headcount, server + local);
  return { admitted, remaining: entry.headcount - admitted, queued: local };
}

/**
 * Sign-out on a shared tablet: drop today's cached guest list and counters. The offline queue and the
 * per-guest marks stay (the queue is only synced by the staff member who made it; marks prevent double check-ins).
 */
export function clearGateCacheForSignOut() {
  try {
    localStorage.removeItem(K_MANIFEST);
    localStorage.removeItem("sbi_gate_stats_v1");
  } catch {
    /* ignore */
  }
}

export function getSimOffline(): boolean {
  return read<boolean>(K_SIM, false);
}
export function setSimOffline(v: boolean) {
  write(K_SIM, v);
}

export type OfflineLookup =
  | { kind: "invalid" }
  | { kind: "no_manifest" }
  | { kind: "stale_manifest"; manifestDate: string }
  | { kind: "not_listed" }
  | { kind: "found"; entry: ManifestEntry };

/**
 * Match a scanned code against today's cached manifest: sha256(full signed QR payload / wristband code) == entry.k.
 * Wristbands linked on this tablet after the manifest was fetched are matched through `known.bands`.
 */
export async function offlineLookup(raw: string, m: LoadedManifest | null, known?: LocalKnown): Promise<OfflineLookup> {
  const shape = parseScanShape(raw);
  const src = offlineKeySource(shape);
  if (!src) return { kind: "invalid" };
  if (!m) return { kind: "no_manifest" };
  if (m.manifest.date !== jmDateString()) return { kind: "stale_manifest", manifestDate: m.manifest.date };
  const hash = await sha256Hex(src);
  const entry = m.index.get(hash);
  if (entry) return { kind: "found", entry };
  const linkedTo = known?.bands[hash];
  if (linkedTo) {
    const base = m.manifest.entries.find((e) => e.accountId === linkedTo);
    if (base) return { kind: "found", entry: { ...base, k: hash, t: "wb" } };
  }
  return { kind: "not_listed" };
}
