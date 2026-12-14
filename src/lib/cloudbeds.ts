import { randomBytes } from "crypto";
import { after } from "next/server";
import type { PoolClient } from "pg";
import { q, tx, newRef } from "./db";
import { quote, todayJM, jmdSum, ENTRY, DAY_PASS, FAMILY_PASS, type PassKey } from "./passes";
import { getCapacity, phaseFor, taken, LAST_ENTRY } from "./capacity";
import { emailTicketIfNeeded } from "./email";

/*
 * Cloudbeds Day Pass import (READ-ONLY: this module only ever sends GET requests to Cloudbeds).
 * Guests book and pay on the hotel's Cloudbeds booking engine; this is the ONLY source of tickets.
 * Each Cloudbeds "Day Pass" room line becomes one flow_ticket (source 'cloudbeds', ext_ref
 * '<reservationID>:<subReservationID>', or '<reservationID>:<n>' when Cloudbeds gives no usable
 * subReservationID) so the gate, kitchen and capacity count see Cloudbeds guests.
 *
 * Paid gate: a ticket is only 'paid' (valid at the gate, emailed its QR) once Cloudbeds shows the reservation
 * fully paid, confirmed with a getReservation call (see isPaid). Until then it is 'pending': it holds its
 * spot in the capacity count, but gets no email and is refused at the gate. Later syncs and webhooks re-check.
 * Everything is a no-op unless CLOUDBEDS_API_KEY is set.
 */

const API = "https://api.cloudbeds.com/api/v1.2/";
export const CB_ROOM_TYPE = "304674760831104"; // "Day Pass"
const DEFAULT_PROPERTY = "240736962195648";
const WINDOW_DAYS = 60; // import visits today..today+60
const PAGE_SIZE = 100;
const MAX_PAGES = 30;

/** Cloudbeds rate plans (ratePlanID and the per-plan rateID both seen in API responses) → our pass. */
const PLAN_BY_ID: Record<string, PassKey> = {
  "305374854860992": "entry", "305374855286912": "entry", // Beach Escape (US$16, 1 adult)
  "305693411922112": "day", "305693412339841": "day", // Sunny Experience (US$48, 1 person)
  "305693729882304": "family", "305693730336896": "family", // Family Escape (US$58, up to 4 people)
  "304674761146560": "day", // base / standard Day Pass rate
};
const PLAN_BY_NAME: [RegExp, PassKey][] = [[/beach escape/i, "entry"], [/sunny experience/i, "day"], [/family escape/i, "family"]];
const ACTIVE = new Set(["confirmed", "not_confirmed", "checked_in", "checked_out"]);
/** Reservation statuses that can count as paid (a not_confirmed reservation is held as 'pending', never paid). */
const PAID_STATUSES = new Set(["confirmed", "checked_in"]);

export const cbConfigured = () => !!process.env.CLOUDBEDS_API_KEY?.trim();
export const propertyId = () => process.env.CLOUDBEDS_PROPERTY_ID?.trim() || DEFAULT_PROPERTY;

/* ---------- Shapes (only the fields we read) ---------- */

export type CbRoom = {
  roomTypeID?: string | null; rateID?: string | null; ratePlanID?: string | null; rateName?: string | null;
  ratePlanNamePublic?: string | null; ratePlanNamePrivate?: string | null;
  adults?: string | number | null; children?: string | number | null;
  roomCheckIn?: string | null; roomStatus?: string | null; subReservationID?: string | null;
  guestID?: string | null; guestName?: string | null; detailedRoomRates?: Record<string, number | string> | unknown[] | null;
};
export type CbGuest = {
  guestID?: string | null; guestFirstName?: string | null; guestLastName?: string | null; guestName?: string | null;
  guestEmail?: string | null; guestPhone?: string | null; guestCellPhone?: string | null; isMainGuest?: boolean | null;
};
type CbBalanceDetailed = { grandTotal?: number | string | null; paid?: number | string | null };
export type CbReservation = {
  reservationID: string; status: string; dateCreated?: string | null;
  balance?: number | string | null; balanceDetailed?: CbBalanceDetailed | CbBalanceDetailed[] | null; propertyID?: string | null;
  reservationCheckIn?: string | null; startDate?: string | null; guestID?: string | null; guestName?: string | null;
  rooms?: CbRoom[] | null; guestList?: Record<string, CbGuest> | CbGuest[] | null;
};

/** One Cloudbeds Day Pass room line, mapped to our terms. */
export type CbLine = {
  extRef: string; reservationID: string; active: boolean; cbStatus: string;
  pass: PassKey; known: boolean; rateLabel: string;
  adults: number; children: number; people: number; items: Record<string, number>;
  /** Guests Cloudbeds lists on the unit (adults + children). Admission comes from the package, not from this. */
  cbGuests: number;
  visitDate: string; total: number; jmd: number | null;
  name: string; email: string; phone: string; createdLocal: string | null;
};

const n0 = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
const clean = (v: unknown, max = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Cloudbeds sends money as numbers or strings ("160.00"); anything unreadable is NaN. */
const money = (v: unknown) => (v === null || v === undefined || v === "" ? NaN : Number(String(v).replace(/,/g, "").trim()));

/**
 * Paid gate: the reservation is confirmed (or checked in), nothing is owed, and Cloudbeds' own breakdown
 * shows paid >= grand total > 0. A deposit-only, unpaid, cancelled or unreadable reservation is NOT paid.
 * balanceDetailed may be one object or (for group/multi-room) a list, which is summed.
 */
export function isPaid(r: Pick<CbReservation, "status" | "balance" | "balanceDetailed"> | null | undefined): boolean {
  if (!r || !PAID_STATUSES.has(String(r.status ?? ""))) return false;
  const balance = money(r.balance);
  if (!Number.isFinite(balance) || balance > 0.005) return false;
  const parts = Array.isArray(r.balanceDetailed) ? r.balanceDetailed : r.balanceDetailed ? [r.balanceDetailed] : [];
  if (!parts.length) return false;
  let paid = 0, grand = 0;
  for (const p of parts) {
    const pd = money(p?.paid), gt = money(p?.grandTotal);
    if (!Number.isFinite(pd) || !Number.isFinite(gt)) return false;
    paid += pd; grand += gt;
  }
  return grand > 0 && paid + 0.005 >= grand;
}
/** From list data (getReservationsWithRateDetails): false when it already shows the reservation isn't paid, so no confirming call is needed. */
function mayBePaid(r: CbReservation): boolean {
  if (!PAID_STATUSES.has(String(r.status ?? ""))) return false;
  if (r.balance === undefined && r.balanceDetailed === undefined) return true; // no money fields: ask getReservation
  return isPaid(r);
}

function planFor(r: CbRoom): { pass: PassKey; known: boolean } {
  for (const id of [r.ratePlanID, r.rateID]) if (id && PLAN_BY_ID[String(id)]) return { pass: PLAN_BY_ID[String(id)], known: true };
  const names = [r.ratePlanNamePublic, r.ratePlanNamePrivate, r.rateName].filter(Boolean).join(" ");
  for (const [re, pass] of PLAN_BY_NAME) if (re.test(names)) return { pass, known: true };
  return { pass: "day", known: false };
}

/**
 * All Day Pass room lines of a reservation. Each line is keyed on its Cloudbeds subReservationID, which stays
 * the same when other rooms are added, removed or changed; position (':1', ':2', …) is only the fallback
 * when a reservation's Day Pass rooms don't all carry distinct subReservationIDs.
 */
export function linesFor(res: CbReservation): CbLine[] {
  const rid = clean(res.reservationID, 40);
  if (!rid) return [];
  const rooms = (res.rooms ?? []).filter((r) => String(r.roomTypeID ?? "") === CB_ROOM_TYPE);
  const order = rooms.map((r, i) => ({ r, i })).sort((a, b) => String(a.r.subReservationID ?? "").localeCompare(String(b.r.subReservationID ?? "")) || a.i - b.i);
  const guests: CbGuest[] = Array.isArray(res.guestList) ? res.guestList : Object.values(res.guestList ?? {});
  const main = guests.find((g) => g.isMainGuest) ?? guests.find((g) => g.guestID && g.guestID === res.guestID) ?? guests[0];
  const status = clean(res.status, 30);
  const subs = order.map(({ r }) => clean(r.subReservationID, 40).replace(/[^\w-]/g, ""));
  const bySub = subs.every((x) => x) && new Set(subs).size === subs.length;
  return order.map(({ r }, i) => {
    const { pass, known } = planFor(r);
    let a = n0(r.adults), c = n0(r.children);
    const cbGuests = a + c;
    // One unit = one pass, sized by the package (not by Cloudbeds' adults/children): Family admits 4,
    // Beach Escape and Sunny Experience admit 1. A unit for one child stays "1 child" (same price).
    if (pass === "family") { a = Math.min(4, Math.max(1, a)); c = 4 - a; }
    else if (a >= 1 || c < 1) { a = 1; c = 0; }
    else { a = 0; c = 1; }
    const qq = quote({ pass, adults: a, children: c });
    const people = qq?.people ?? a + c;
    const list = qq?.total ?? (pass === "entry" ? ENTRY * people : pass === "family" ? FAMILY_PASS : DAY_PASS * people);
    const rates = r.detailedRoomRates && !Array.isArray(r.detailedRoomRates) ? Object.values(r.detailedRoomRates) : [];
    const cb = Math.round(rates.reduce<number>((s, v) => s + (Number(v) || 0), 0) * 100);
    const total = cb > 0 ? cb : list;
    const g = guests.find((x) => x.guestID && x.guestID === r.guestID) ?? main;
    const name = clean([g?.guestFirstName, g?.guestLastName].filter(Boolean).join(" ")) || clean(r.guestName) || clean(g?.guestName) || clean(res.guestName) || "Cloudbeds guest";
    const email = clean(g?.guestEmail || main?.guestEmail, 120);
    const phone = clean(g?.guestPhone || g?.guestCellPhone || main?.guestPhone || main?.guestCellPhone, 30);
    const roomStatus = clean(r.roomStatus, 30);
    return {
      extRef: `${rid}:${bySub ? subs[i] : i + 1}`, reservationID: rid, cbStatus: status,
      active: ACTIVE.has(status) && roomStatus !== "canceled" && roomStatus !== "no_show",
      pass, known, rateLabel: clean(r.ratePlanNamePublic || r.rateName || r.rateID || r.ratePlanID || "?", 60),
      adults: a, children: c, people, items: qq?.items ?? {}, cbGuests,
      visitDate: clean(r.roomCheckIn || res.reservationCheckIn || res.startDate, 10),
      total, jmd: qq && total === qq.total ? jmdSum(qq.lineItems) : null,
      name, email: /^\S+@\S+\.\S+$/.test(email) ? email : "", phone, createdLocal: res.dateCreated ? clean(res.dateCreated, 19) : null,
    };
  });
}

/* ---------- Applying lines to our database ---------- */

export type ApplyResult = { created: string[]; updated: number; cancelled: number; alerts: number; skipped: number; toEmail: string[] };

const addDays = (d: string, n: number) => new Date(new Date(d + "T12:00:00Z").getTime() + n * 86400000).toISOString().slice(0, 10);

async function ev(c: PoolClient, id: string, kind: string, detail: string) {
  await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) VALUES ($1,$2,$3)`, [id, kind, detail.slice(0, 300)]);
}
/** An alert is written once per ticket + text, so re-running the import never repeats it. */
async function alertOnce(c: PoolClient, id: string, detail: string): Promise<number> {
  const r = await c.query(`INSERT INTO flow_event (ticket_id, kind, detail) SELECT $1,'alert',$2 WHERE NOT EXISTS (SELECT 1 FROM flow_event WHERE ticket_id=$1 AND kind='alert' AND detail=$2)`, [id, detail.slice(0, 300)]);
  return r.rowCount ?? 0;
}
async function lockDays(c: PoolClient, days: string[]) {
  for (const d of [...new Set(days)].sort()) await c.query(`SELECT pg_advisory_xact_lock(hashtext('flow-cap-' || $1))`, [d]);
}
async function overCap(c: PoolClient, id: string, date: string): Promise<number> {
  const cap = await getCapacity(c);
  const t = await taken(date, c);
  return t > cap ? alertOnce(c, id, `Over capacity: ${date} now has ${t} booked of ${cap} (Cloudbeds sale) — check`) : 0;
}
async function setItems(c: PoolClient, id: string, items: Record<string, number>) {
  await c.query(`DELETE FROM flow_item WHERE ticket_id=$1`, [id]);
  for (const [item, qty] of Object.entries(items)) await c.query(`INSERT INTO flow_item (ticket_id, item, qty) VALUES ($1,$2,$3)`, [id, item, qty]);
}

type Existing = { id: string; status: string; d: string; pass: PassKey; adults: number; children: number; people: number; total: number; admitted_total: number; inside: number; name: string; email: string; phone: string };

/**
 * Apply one room line. `paid` is the reservation's paid gate: true = confirmed paid, false = Cloudbeds shows it
 * is NOT paid, null = not checked (or the check failed). A line that isn't paid yet only becomes paid on true;
 * a paid, unused ticket goes back to 'pending' only on an explicit false (money owing again, e.g. after a
 * package change or a refund). Returns the new ticket id when one was created. Idempotent. Tickets that
 * became paid (with an email address) are added to res.toEmail.
 */
async function applyLine(l: CbLine, res: ApplyResult, today: string, paidState: boolean | null): Promise<string | null> {
  // A rate plan we don't know is never admissible: it stays 'pending' (no QR) with an admin alert until it is mapped.
  const paid = paidState === true && l.known;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(l.visitDate)) { res.skipped++; return null; }
  return tx(async (c) => {
    const [ex0] = (await c.query(`SELECT to_char(visit_date,'YYYY-MM-DD') d FROM flow_ticket WHERE ext_ref=$1`, [l.extRef])).rows as { d: string }[];
    await lockDays(c, ex0 ? [ex0.d, l.visitDate] : [l.visitDate]);
    const [ex] = (await c.query(
      `SELECT id, status, to_char(visit_date,'YYYY-MM-DD') d, pass, adults, children, people, total, admitted_total, inside, name, email, phone FROM flow_ticket WHERE ext_ref=$1 FOR UPDATE`, [l.extRef])).rows as Existing[];

    if (!ex) {
      if (!l.active || l.visitDate < today || l.visitDate > addDays(today, WINDOW_DAYS)) { res.skipped++; return null; }
      const id = randomBytes(16).toString("base64url");
      await c.query(
        `INSERT INTO flow_ticket (id, ref, pass, adults, children, people, visit_date, name, phone, email, total, currency, jmd_display, status, paid_at, lynk_ref, source, ext_ref)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'usd',$12,$15,CASE WHEN $15='paid' THEN now() END,$13,'cloudbeds',$14)`,
        [id, newRef(), l.pass, l.adults, l.children, l.people, l.visitDate, l.name, l.phone, l.email, l.total, l.jmd, `Cloudbeds ${l.reservationID}`, l.extRef, paid ? "paid" : "pending"]);
      await setItems(c, id, l.items);
      if (paid) {
        await ev(c, id, "paid", `Imported from Cloudbeds ${l.reservationID} (paid in full)`);
        if (l.email) res.toEmail.push(id);
      } else if (!l.known) {
        await ev(c, id, "cb_pending", `Imported from Cloudbeds ${l.reservationID} with an unknown rate plan (${l.rateLabel}) — on hold, no QR, until the plan is mapped`);
      } else {
        await ev(c, id, "cb_pending", `Imported from Cloudbeds ${l.reservationID} (${l.cbStatus || "status unknown"}) — waiting for full payment; spot held, no QR yet`);
      }
      if (!l.known) res.alerts += await alertOnce(c, id, `Unknown Cloudbeds rate plan — check (${l.rateLabel})`);
      await unitAlert(c, id, l, res);
      if (l.visitDate === today) {
        const hhmm = l.createdLocal?.startsWith(today) ? l.createdLocal.slice(11, 16) : "";
        const createdLate = /^\d{2}:\d{2}$/.test(hhmm) && Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) >= LAST_ENTRY;
        if (createdLate || (await phaseFor(today, c)).phase !== "open") res.alerts += await alertOnce(c, id, "Booked on Cloudbeds after entry closed — refund or move date");
      }
      res.alerts += await overCap(c, id, l.visitDate);
      return id;
    }

    // Existing ticket.
    const admitted = ex.admitted_total > 0 || ex.inside > 0;
    if (!l.active) {
      if (ex.status !== "paid" && ex.status !== "pending") return null;
      if (!admitted) {
        await c.query(`UPDATE flow_ticket SET status='declined' WHERE id=$1`, [ex.id]);
        await ev(c, ex.id, "declined", `Cancelled in Cloudbeds (${l.cbStatus || "room cancelled"}) — spot released`);
        res.cancelled++;
      } else {
        res.alerts += await alertOnce(c, ex.id, `Cloudbeds says ${l.cbStatus || "cancelled"} but guest was already admitted — check`);
      }
      return null;
    }
    let changed = false;
    let nowPaid = false;
    if (ex.status === "declined") {
      if (admitted) return null;
      await c.query(`UPDATE flow_ticket SET status=$2, paid_at=CASE WHEN $2='paid' THEN now() END WHERE id=$1`, [ex.id, paid ? "paid" : "pending"]);
      await ev(c, ex.id, paid ? "paid" : "cb_pending", `Re-activated in Cloudbeds ${l.reservationID}${paid ? " (paid in full)" : " — waiting for full payment"}`);
      changed = true;
      nowPaid = paid;
    } else if (ex.status === "pending" && paid) {
      await c.query(`UPDATE flow_ticket SET status='paid', paid_at=now() WHERE id=$1`, [ex.id]);
      await ev(c, ex.id, "paid", `Payment confirmed in Cloudbeds ${l.reservationID} (paid in full)`);
      nowPaid = true;
    } else if (ex.status === "paid" && (paidState === false || !l.known) && l.visitDate >= today) {
      const why = l.known ? "now shows money owing" : `moved to an unknown rate plan (${l.rateLabel})`;
      if (admitted) {
        res.alerts += await alertOnce(c, ex.id, `Cloudbeds ${l.reservationID} ${why} but guest was already admitted — check`);
      } else {
        await c.query(`UPDATE flow_ticket SET status='pending', paid_at=NULL WHERE id=$1`, [ex.id]);
        await ev(c, ex.id, "cb_pending", `Cloudbeds ${l.reservationID} ${why} — pass on hold (spot kept)`);
        if (!l.known) res.alerts += await alertOnce(c, ex.id, `Unknown Cloudbeds rate plan — check (${l.rateLabel})`);
        changed = true;
      }
    }
    const diffs: string[] = [];
    if (ex.d !== l.visitDate) diffs.push(`date ${ex.d} → ${l.visitDate}`);
    if (ex.pass !== l.pass || ex.adults !== l.adults || ex.children !== l.children || ex.people !== l.people) diffs.push(`pass ${ex.pass} ${ex.people}p → ${l.pass} ${l.people}p`);
    else if (ex.total !== l.total) diffs.push(`price ${ex.total / 100} → ${l.total / 100}`);
    if (diffs.length) {
      if (admitted) {
        res.alerts += await alertOnce(c, ex.id, `Changed in Cloudbeds after guest was admitted (${diffs.join(", ")}) — check`);
      } else {
        await c.query(`UPDATE flow_ticket SET visit_date=$2, pass=$3, adults=$4, children=$5, people=$6, total=$7, jmd_display=$8 WHERE id=$1`,
          [ex.id, l.visitDate, l.pass, l.adults, l.children, l.people, l.total, l.jmd]);
        await setItems(c, ex.id, l.items);
        await ev(c, ex.id, "changed", `Cloudbeds change: ${diffs.join(", ")}`);
        if (!l.known) res.alerts += await alertOnce(c, ex.id, `Unknown Cloudbeds rate plan — check (${l.rateLabel})`);
        changed = true;
      }
    }
    // Contact details: keep in step silently (no event), only when Cloudbeds has a value.
    if ((l.name !== "Cloudbeds guest" && l.name !== ex.name) || (l.email && l.email !== ex.email) || (l.phone && l.phone !== ex.phone)) {
      await c.query(`UPDATE flow_ticket SET name=$2, email=$3, phone=$4 WHERE id=$1`,
        [ex.id, l.name !== "Cloudbeds guest" ? l.name : ex.name, l.email || ex.email, l.phone || ex.phone]);
    }
    if (changed) { res.updated++; res.alerts += await overCap(c, ex.id, admitted ? ex.d : l.visitDate); await unitAlert(c, ex.id, l, res); }
    // Just became paid: send the receipt + QR (sendTicketEmail sends each ticket at most once).
    if (nowPaid && (l.email || ex.email)) res.toEmail.push(ex.id);
    return null;
  });
}

/** Each unit admits its package size (Entry/Day 1, Family 4); flag a Cloudbeds unit that lists more guests than that. */
async function unitAlert(c: PoolClient, id: string, l: CbLine, res: ApplyResult) {
  if (l.cbGuests > l.people) res.alerts += await alertOnce(c, id, `Cloudbeds lists ${l.cbGuests} guests on one ${l.rateLabel} unit; the pass admits ${l.people} — check what was paid and the rate's occupancy limit in Cloudbeds`);
}

/** A reservation's paid/pending tickets whose room line is gone (room removed, or no longer a Day Pass room): release them. */
async function dropMissing(reservationID: string, seen: Set<string>, res: ApplyResult) {
  const rows = await q<{ id: string; ext_ref: string }>(
    `SELECT id, ext_ref FROM flow_ticket WHERE source='cloudbeds' AND status IN ('paid','pending') AND split_part(ext_ref, ':', 1)=$1`, [reservationID]);
  for (const r of rows) {
    if (seen.has(r.ext_ref)) continue;
    await tx(async (c) => {
      const [t] = (await c.query(`SELECT id, status, admitted_total, inside FROM flow_ticket WHERE id=$1 FOR UPDATE`, [r.id])).rows as { id: string; status: string; admitted_total: number; inside: number }[];
      if (!t || (t.status !== "paid" && t.status !== "pending")) return;
      if (t.admitted_total > 0 || t.inside > 0) {
        res.alerts += await alertOnce(c, t.id, `Room removed from Cloudbeds ${reservationID} but guest was already admitted — check`);
        return;
      }
      await c.query(`UPDATE flow_ticket SET status='declined' WHERE id=$1`, [t.id]);
      await ev(c, t.id, "declined", `Room removed from Cloudbeds ${reservationID} (or no longer a Day Pass) — spot released`);
      res.cancelled++;
    });
  }
}

/**
 * Confirms a reservation is paid with one getReservation call, cached per reservation for this checker's lifetime.
 * true = paid in full, false = Cloudbeds answered and it is not, null = couldn't ask (error): treated as "not
 * paid yet" for new payments, but never used to take a paid pass away.
 */
export type PaidChecker = { check: (reservationID: string) => Promise<boolean | null>; calls: () => number };
export function paidChecker(): PaidChecker {
  const cache = new Map<string, Promise<boolean | null>>();
  let calls = 0;
  return {
    calls: () => calls,
    check: (rid) => {
      let p = cache.get(rid);
      if (!p) {
        calls++;
        p = cbGetOne("getReservation", { propertyID: propertyId(), reservationID: rid })
          .then((r) => (r ? isPaid(r) : null))
          .catch((e) => { console.error("Cloudbeds getReservation failed:", safeErr(e)); return null; }); // unknown: re-checked later
        cache.set(rid, p);
      }
      return p;
    },
  };
}

/**
 * Apply a batch of Cloudbeds reservations (exported for tests). Returns the tickets that should get their
 * receipt email in `toEmail` (just became paid, with an address); pass `{ email: true }` to send them here.
 * The paid gate is asked with getReservation only when needed:
 *  - a line could become paid (new in the import window, or currently pending/declined) and the list data
 *    doesn't already rule it out, or
 *  - an unused PAID ticket's package, people or price changed (an upgrade may leave money owing).
 * When the list data itself shows money owing (or the reservation is no longer confirmed), unused paid
 * tickets go back to 'pending' without a call.
 */
export async function applyReservations(list: CbReservation[], opts: { email?: boolean; checker?: PaidChecker } = {}): Promise<ApplyResult> {
  const res: ApplyResult = { created: [], updated: 0, cancelled: 0, alerts: 0, skipped: 0, toEmail: [] };
  const today = todayJM();
  const checker = opts.checker ?? paidChecker();
  for (const r of list) {
    const lines = linesFor(r);
    const rid = clean(r.reservationID, 40);
    let paid: boolean | null = null;
    const live = lines.filter((l) => l.active);
    if (rid && live.length) {
      type Row = { ext_ref: string; status: string; pass: string; people: number; total: number; used: boolean };
      const st = new Map((await q<Row>(
        `SELECT ext_ref, status, pass, people, total, (admitted_total > 0 OR inside > 0) used FROM flow_ticket WHERE ext_ref = ANY($1::text[])`,
        [live.map((l) => l.extRef)])).map((x) => [x.ext_ref, x]));
      const inWindow = (l: CbLine) => /^\d{4}-\d{2}-\d{2}$/.test(l.visitDate) && l.visitDate >= today && l.visitDate <= addDays(today, WINDOW_DAYS);
      const mayBecomePaid = live.some((l) => { if (!l.known) return false; const x = st.get(l.extRef); return x ? x.status !== "paid" : inWindow(l); });
      const paidChanged = live.some((l) => { const x = st.get(l.extRef); return !!x && x.status === "paid" && !x.used && (x.pass !== l.pass || x.people !== l.people || x.total !== l.total); });
      const hasPaid = live.some((l) => st.get(l.extRef)?.status === "paid");
      if (!mayBePaid(r)) {
        // The list already shows it isn't paid. checked_out says nothing about money: leave paid tickets alone.
        paid = String(r.status ?? "") === "checked_out" && hasPaid ? null : false;
      } else if (mayBecomePaid || paidChanged) {
        paid = await checker.check(rid);
      } else if (hasPaid && r.balance === undefined && r.balanceDetailed === undefined && live.some((l) => l.visitDate >= today)) {
        // The list carried no money fields, so it can't show a refund or new balance: ask, so an unused paid
        // pass can go back to 'pending' (admitted passes are never changed, only flagged).
        paid = await checker.check(rid);
      }
    }
    for (const l of lines) {
      const id = await applyLine(l, res, today, paid);
      if (id) res.created.push(id);
    }
    // Only when Cloudbeds sent the reservation's room list: a reply without rooms says nothing about them.
    if (rid && Array.isArray(r.rooms) && r.rooms.length) await dropMissing(rid, new Set(lines.map((l) => l.extRef)), res);
  }
  if (opts.email) await sendReceipts(res.toEmail);
  return res;
}

/** Receipt + QR email (off until RESEND_FROM is set; never throws; each ticket is emailed at most once). */
async function sendReceipts(ids: string[]) {
  for (const id of ids) await emailTicketIfNeeded(id);
}

/* ---------- Talking to Cloudbeds (GET only) ---------- */

function safeErr(e: unknown): string {
  const key = process.env.CLOUDBEDS_API_KEY?.trim();
  let m = (e as Error)?.name === "TimeoutError" ? "Timed out reaching Cloudbeds" : String((e as Error)?.message ?? e);
  if (key) m = m.split(key).join("***");
  return m.replace(/[^\w .,:;()/'-]/g, "").slice(0, 160);
}

async function cbGet(method: string, params: Record<string, string>): Promise<{ data: CbReservation[]; total: number }> {
  const url = API + method + "?" + new URLSearchParams(params).toString();
  const r = await fetch(url, { method: "GET", headers: { "x-api-key": process.env.CLOUDBEDS_API_KEY!.trim(), accept: "application/json" }, signal: AbortSignal.timeout(10000), cache: "no-store" });
  const j = (await r.json().catch(() => null)) as { success?: boolean; data?: CbReservation[]; total?: number; message?: string } | null;
  if (!r.ok || !j || j.success === false) throw new Error(`Cloudbeds HTTP ${r.status}${j?.message ? " " + String(j.message).slice(0, 80) : ""}`);
  return { data: Array.isArray(j.data) ? j.data : [], total: Number(j.total) || 0 };
}

async function cbGetOne(method: string, params: Record<string, string>): Promise<CbReservation | null> {
  const url = API + method + "?" + new URLSearchParams(params).toString();
  const r = await fetch(url, { method: "GET", headers: { "x-api-key": process.env.CLOUDBEDS_API_KEY!.trim(), accept: "application/json" }, signal: AbortSignal.timeout(10000), cache: "no-store" });
  const j = (await r.json().catch(() => null)) as { success?: boolean; data?: CbReservation; message?: string } | null;
  if (!r.ok || !j || j.success === false) throw new Error(`Cloudbeds HTTP ${r.status}${j?.message ? " " + String(j.message).slice(0, 80) : ""}`);
  return j.data && typeof j.data === "object" && !Array.isArray(j.data) ? j.data : null;
}

/** Jamaica wall-clock "YYYY-MM-DD HH:MM:SS" (Cloudbeds compares modifiedFrom in the property's time zone). */
function jmStamp(d: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Jamaica", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${String(Number(p.hour) % 24).padStart(2, "0")}:${p.minute}:${p.second}`;
}

async function getSetting(key: string) { const [r] = await q<{ value: string }>(`SELECT value FROM flow_setting WHERE key=$1`, [key]); return r?.value ?? null; }
async function putSetting(key: string, value: string) { await q(`INSERT INTO flow_setting (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [key, value]); }

export type SyncResult = { ok: boolean; skipped?: string; full?: boolean; fetched?: number; calls?: number; result?: Omit<ApplyResult, "created" | "toEmail"> & { created: number }; error?: string };

/**
 * Pull Day Pass reservations and apply them. A full pull (visits today..today+60) runs on the first sync and
 * then at most once a day; otherwise only reservations modified since the last good sync (minus 10 min).
 * Only one sync runs at a time (a lease row in flow_setting; a stalled holder's lease expires after 10 minutes).
 */
export async function syncCloudbeds(opts: { full?: boolean } = {}): Promise<SyncResult> {
  if (!cbConfigured()) return { ok: true, skipped: "Cloudbeds not configured" };
  let toEmail: string[] = [];
  const out = await withSyncLock(async () => {
    const started = new Date();
    let calls = 0;
    try {
      const lastOk = await getSetting("cb_last_ok");
      const lastFull = await getSetting("cb_last_full");
      const full = !!opts.full || !lastOk || !lastFull || Date.now() - new Date(lastFull).getTime() > 24 * 3600 * 1000;
      const today = todayJM();
      const params: Record<string, string> = { propertyID: propertyId(), includeGuestsDetails: "true", pageSize: String(PAGE_SIZE) };
      if (full) { params.reservationCheckOutFrom = today; params.reservationCheckOutTo = addDays(today, WINDOW_DAYS + 1); }
      else params.modifiedFrom = jmStamp(new Date(new Date(lastOk!).getTime() - 10 * 60 * 1000));
      const all: CbReservation[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        calls++;
        const r = await cbGet("getReservationsWithRateDetails", { ...params, pageNumber: String(page) });
        all.push(...r.data);
        if (r.data.length < PAGE_SIZE || all.length >= r.total) break;
      }
      const checker = paidChecker();
      const applied = await applyReservations(all, { checker });
      calls += checker.calls();
      toEmail = applied.toEmail;
      await putSetting("cb_last_ok", started.toISOString());
      if (full) await putSetting("cb_last_full", started.toISOString());
      await q(`DELETE FROM flow_setting WHERE key='cb_last_error'`);
      const result = { created: applied.created.length, updated: applied.updated, cancelled: applied.cancelled, alerts: applied.alerts, skipped: applied.skipped };
      await putSetting("cb_last_result", `${full ? "full" : "changes"}: ${all.length} reservation(s), ${result.created} new, ${result.updated} updated, ${result.cancelled} cancelled, ${result.alerts} alert(s)`);
      return { ok: true, full, fetched: all.length, calls, result };
    } catch (e) {
      const error = safeErr(e);
      console.error("Cloudbeds sync failed:", error);
      await putSetting("cb_last_error", `${new Date().toISOString()} ${error}`).catch(() => {});
      return { ok: false, calls, error };
    }
  });
  await sendReceipts(toEmail); // after the lock is released, so slow email can't stretch the sync
  return out;
}

async function withSyncLock(fn: () => Promise<SyncResult>): Promise<SyncResult> {
  // A lease row instead of a held connection: no pool connection sits idle for the whole sync, and a
  // holder that dies or stalls loses the lease after 10 minutes (longer than the slowest possible sync).
  const mine = `${new Date().toISOString()} ${randomBytes(6).toString("hex")}`;
  const got = await q(
    `INSERT INTO flow_setting (key, value) VALUES ('cb_sync_lock', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value
     WHERE CASE WHEN flow_setting.value ~ '^\\d{4}-\\d{2}-\\d{2}T\\S+ ' THEN split_part(flow_setting.value, ' ', 1)::timestamptz < now() - interval '10 minutes' ELSE true END
     RETURNING key`, [mine]);
  if (!got.length) return { ok: true, skipped: "A sync is already running" };
  try {
    return await fn();
  } finally {
    await q(`DELETE FROM flow_setting WHERE key='cb_sync_lock' AND value=$1`, [mine]).catch(() => {});
  }
}

/**
 * Webhook: re-import one reservation (reservation/created, reservation/status_changed). One
 * getReservationsWithRateDetails call for the reservation, plus one getReservation when it may have
 * just become paid. Idempotent (tickets are keyed on the room line; emails go out at most once). Never throws.
 */
export async function syncReservation(reservationID: string): Promise<SyncResult> {
  const rid = clean(reservationID, 40);
  if (!cbConfigured()) return { ok: true, skipped: "Cloudbeds not configured" };
  if (!/^[A-Za-z0-9-]{1,40}$/.test(rid)) return { ok: false, error: "bad reservation id" };
  if ((await getSetting("cb_enabled").catch(() => null)) === "0") return { ok: true, skipped: "Cloudbeds sync is off" };
  let calls = 1;
  try {
    const r = await cbGet("getReservationsWithRateDetails", { propertyID: propertyId(), reservationID: rid, includeGuestsDetails: "true", pageSize: "10", pageNumber: "1" });
    const list = r.data.filter((x) => clean(x.reservationID, 40) === rid);
    const checker = paidChecker();
    const applied = await applyReservations(list, { checker });
    calls += checker.calls();
    await sendReceipts(applied.toEmail);
    return { ok: true, fetched: list.length, calls, result: { created: applied.created.length, updated: applied.updated, cancelled: applied.cancelled, alerts: applied.alerts, skipped: applied.skipped } };
  } catch (e) {
    const error = safeErr(e);
    console.error("Cloudbeds webhook sync failed:", error);
    await putSetting("cb_last_error", `${new Date().toISOString()} webhook ${rid}: ${error}`).catch(() => {});
    return { ok: false, calls, error };
  }
}

/** Atomically claim the right to sync if the last attempt is older than `seconds`. */
async function claim(seconds: number, key = "cb_last_sync"): Promise<boolean> {
  const r = await q(
    `INSERT INTO flow_setting (key, value) VALUES ($3, $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value
     WHERE CASE WHEN flow_setting.value ~ '^\\d{4}-\\d{2}-\\d{2}T' THEN flow_setting.value::timestamptz < now() - make_interval(secs => $2) ELSE true END
     RETURNING key`, [new Date().toISOString(), seconds, key]);
  return r.length > 0;
}

/**
 * Gate scan of a Cloudbeds pass still waiting for payment: re-import that one reservation (a payment taken
 * after the booking, e.g. at the front desk, sends no status webhook). At most once a minute per reservation,
 * waits at most `timeoutMs` (the sync carries on in the background). Never throws.
 */
export async function recheckReservation(reservationID: string, timeoutMs = 6000): Promise<void> {
  try {
    const rid = clean(reservationID, 40);
    if (!/^[A-Za-z0-9-]{1,40}$/.test(rid) || !(await enabled())) return;
    await q(`DELETE FROM flow_setting WHERE key LIKE 'cb_recheck:%' AND CASE WHEN value ~ '^\\d{4}-\\d{2}-\\d{2}T' THEN value::timestamptz < now() - interval '1 day' ELSE true END`);
    if (!(await claim(60, `cb_recheck:${rid}`))) return;
    const p = syncReservation(rid).catch(() => undefined);
    try { after(() => p); } catch { /* outside a request */ }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([p, new Promise<void>((r) => { timer = setTimeout(r, timeoutMs); })]);
    clearTimeout(timer);
  } catch (e) {
    console.error("recheckReservation:", safeErr(e));
  }
}

async function enabled(): Promise<boolean> {
  return cbConfigured() && (await getSetting("cb_enabled")) !== "0";
}

/**
 * Lazy sync: called from busy pages. Syncs at most once per 10 minutes and never holds the page up
 * for more than ~4 s (the sync keeps going in the background). Never throws.
 */
export async function ensureCloudbedsFresh(timeoutMs = 4000): Promise<void> {
  try {
    if (!(await enabled())) return;
    if (!(await claim(600))) return;
    const p = syncCloudbeds().catch((e) => { console.error("Cloudbeds sync error:", safeErr(e)); });
    try { after(() => p); } catch { /* outside a request: nothing to keep alive */ }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([p, new Promise<void>((r) => { timer = setTimeout(r, timeoutMs); })]);
    clearTimeout(timer);
  } catch (e) {
    console.error("ensureCloudbedsFresh:", safeErr(e));
  }
}

/** Admin button / cron: sync now, at most once per 60 s. */
export async function syncCloudbedsNow(opts: { full?: boolean } = {}): Promise<SyncResult> {
  if (!cbConfigured()) return { ok: false, skipped: "CLOUDBEDS_API_KEY is not set" };
  if (!(await claim(60))) return { ok: true, skipped: "Synced less than a minute ago — try again shortly" };
  return syncCloudbeds(opts);
}

/** Status for the admin page (no secrets). */
export async function cloudbedsStatus() {
  const rows = await q<{ key: string; value: string }>(`SELECT key, value FROM flow_setting WHERE key IN ('cb_last_sync','cb_last_ok','cb_last_full','cb_last_error','cb_last_result','cb_enabled')`);
  const v = (k: string) => rows.find((r) => r.key === k)?.value ?? null;
  return { configured: cbConfigured(), enabled: v("cb_enabled") !== "0", lastTry: v("cb_last_sync"), lastOk: v("cb_last_ok"), lastFull: v("cb_last_full"), lastError: v("cb_last_error"), lastResult: v("cb_last_result") };
}
