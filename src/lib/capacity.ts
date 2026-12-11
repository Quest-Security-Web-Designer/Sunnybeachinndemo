import type { PoolClient } from "pg";
import { q } from "./db";
import { todayJM } from "./passes";

export const LAST_ENTRY = 16 * 60; // 4:00 PM — no more bookings or entry for today
export const BEACH_CLOSE = 17 * 60; // 5:00 PM — beach closes, clear everyone out

type Runner = { query: PoolClient["query"] } | null;
async function run<T>(c: Runner, sql: string, p: unknown[]): Promise<T[]> {
  if (c) return (await c.query(sql, p)).rows as T[];
  return q<T>(sql, p);
}

async function setting(key: string, c: Runner = null): Promise<string | null> {
  const [r] = await run<{ value: string }>(c, `SELECT value FROM flow_setting WHERE key=$1`, [key]);
  return r?.value ?? null;
}

/** Minutes since midnight in Jamaica. Admin can set a demo time ("HH:MM") to show the 4 PM / 5 PM rules. */
export async function nowMinutesJM(c: Runner = null): Promise<{ minutes: number; demo: boolean }> {
  const demo = await setting("demo_time", c);
  if (demo && /^\d{2}:\d{2}$/.test(demo)) {
    const [h, m] = demo.split(":").map(Number);
    return { minutes: h * 60 + m, demo: true };
  }
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Jamaica", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === "hour")?.value) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value);
  return { minutes: h * 60 + m, demo: false };
}

export type Phase = "open" | "entry_closed" | "beach_closed";
export async function phaseFor(date: string, c: Runner = null): Promise<{ phase: Phase; minutes: number; demo: boolean }> {
  const now = await nowMinutesJM(c);
  if (date !== todayJM()) return { phase: date < todayJM() ? "beach_closed" : "open", ...now };
  const phase: Phase = now.minutes >= BEACH_CLOSE ? "beach_closed" : now.minutes >= LAST_ENTRY ? "entry_closed" : "open";
  return { phase, ...now };
}
/** True once today's 4 PM cut-off has passed: no new bookings or entries for today. */
export async function closedForToday(date: string, c: Runner = null): Promise<boolean> {
  return (await phaseFor(date, c)).phase !== "open";
}

export async function getCapacity(c: Runner = null): Promise<number> {
  const n = Number(await setting("capacity", c));
  return Number.isInteger(n) && n > 0 ? n : 200;
}

/* ---------- Cloudbeds hold-back ----------
 * The Day Pass is also sold on Cloudbeds (17 units, at most 10 of them Family). Cloudbeds doesn't know
 * about our sales, so our own site keeps back the worst case Cloudbeds could still sell for a day.
 * Imported Cloudbeds tickets are already in taken(); the hold covers what Cloudbeds hasn't sold yet.
 */
export type CbSettings = { configured: boolean; enabled: boolean; active: boolean; units: number; familyUnits: number; unitPeople: number };
const intSetting = (v: string | null, dflt: number) => { const n = Number(v); return v !== null && Number.isInteger(n) && n >= 0 && n <= 1000 ? n : dflt; };
export async function cbSettings(c: Runner = null): Promise<CbSettings> {
  const rows = await run<{ key: string; value: string }>(c, `SELECT key, value FROM flow_setting WHERE key IN ('cb_enabled','cb_units','cb_family_units','cb_unit_people')`, []);
  const v = (k: string) => rows.find((r) => r.key === k)?.value ?? null;
  const configured = !!process.env.CLOUDBEDS_API_KEY?.trim();
  const enabled = v("cb_enabled") !== "0";
  // The hold applies whenever it is switched on, key or no key: Cloudbeds sells Day Pass units either way
  // (without the key nothing is imported, so the full worst case stays held).
  return { configured, enabled, active: enabled, units: intSetting(v("cb_units"), 17), familyUnits: intSetting(v("cb_family_units"), 10), unitPeople: Math.min(4, Math.max(1, intSetting(v("cb_unit_people"), 1))) };
}
/** Worst-case additional people Cloudbeds could still sell: each Family unit admits up to 4, any other unit `unitPeople` (default 1). */
export function holdFrom(s: Pick<CbSettings, "active" | "units" | "familyUnits"> & { unitPeople?: number }, unitsBooked: number, familyBooked: number): number {
  if (!s.active) return 0;
  const u = Math.max(0, s.units - unitsBooked);
  const f = Math.min(Math.max(0, s.familyUnits - familyBooked), u);
  return f * 4 + (u - f) * (s.unitPeople ?? 1);
}
/** Paid Cloudbeds tickets for a date: units (one ticket per Cloudbeds room line), Family units, people. */
export async function cbBooked(date: string, c: Runner = null): Promise<{ units: number; family: number; people: number }> {
  const [r] = await run<{ units: number; family: number; people: number }>(c,
    `SELECT COUNT(*)::int units, COUNT(*) FILTER (WHERE pass='family')::int family, COALESCE(SUM(people),0)::int people
     FROM flow_ticket WHERE visit_date=$1 AND status='paid' AND source='cloudbeds'`, [date]);
  return r;
}
export async function cbHold(date: string, c: Runner = null): Promise<number> {
  const s = await cbSettings(c);
  if (!s.active) return 0;
  const b = await cbBooked(date, c);
  return holdFrom(s, b.units, b.family);
}

/** People counted out at the exit without scanning a code. */
export async function quickExits(date: string, c: Runner = null): Promise<number> {
  const [r] = await run<{ n: number }>(c, `SELECT COALESCE(SUM(n),0)::int AS n FROM flow_exit WHERE visit_date=$1`, [date]);
  return r.n;
}

/** Spots held for a date: paid tickets (and fresh unpaid holds) minus everyone who has left. */
export async function taken(date: string, c: Runner = null, excludeId?: string): Promise<number> {
  const [r] = await run<{ n: number }>(c,
    `SELECT COALESCE(SUM(people - left_total),0)::int AS n FROM flow_ticket
     WHERE visit_date=$1 AND id <> $2 AND (status='paid' OR (status='pending' AND created_at > now() - interval '35 minutes'))`,
    [date, excludeId ?? ""]);
  return Math.max(0, r.n - (await quickExits(date, c)));
}

/** People on the beach right now (scanned in, minus scanned out, minus quick exits). */
export async function onBeach(date: string, c: Runner = null): Promise<number> {
  const [r] = await run<{ n: number }>(c, `SELECT COALESCE(SUM(inside),0)::int AS n FROM flow_ticket WHERE visit_date=$1 AND status='paid'`, [date]);
  return Math.max(0, r.n - (await quickExits(date, c)));
}

/**
 * Patron-facing availability for the date picker: yes/no per day, never a number.
 * A day is unavailable when it can't fit the group (or today's 4 PM cut-off has passed).
 */
export async function availability(from: string, days: number, people: number): Promise<{ date: string; available: boolean; closed?: true }[]> {
  const cap = await getCapacity();
  const rows = await q<{ d: string; n: number }>(
    `WITH held AS (
       SELECT visit_date, SUM(people - left_total)::int AS n FROM flow_ticket
       WHERE visit_date >= $1::date AND visit_date < $1::date + $2::int
         AND (status='paid' OR (status='pending' AND created_at > now() - interval '35 minutes'))
       GROUP BY visit_date),
     gone AS (
       SELECT visit_date, SUM(n)::int AS n FROM flow_exit
       WHERE visit_date >= $1::date AND visit_date < $1::date + $2::int GROUP BY visit_date)
     SELECT to_char(h.visit_date,'YYYY-MM-DD') d, GREATEST(0, h.n - COALESCE(g.n,0))::int n
     FROM held h LEFT JOIN gone g USING (visit_date)`, [from, days]);
  const takenBy = new Map(rows.map((r) => [r.d, r.n]));
  const cb = await cbSettings();
  const cbRows = cb.active ? await q<{ d: string; units: number; family: number }>(
    `SELECT to_char(visit_date,'YYYY-MM-DD') d, COUNT(*)::int units, COUNT(*) FILTER (WHERE pass='family')::int family FROM flow_ticket
     WHERE visit_date >= $1::date AND visit_date < $1::date + $2::int AND status='paid' AND source='cloudbeds' GROUP BY visit_date`, [from, days]) : [];
  const cbBy = new Map(cbRows.map((r) => [r.d, r]));
  const holdFor = (d: string) => holdFrom(cb, cbBy.get(d)?.units ?? 0, cbBy.get(d)?.family ?? 0);
  const todayClosed = await closedForToday(todayJM());
  const out: { date: string; available: boolean; closed?: true }[] = [];
  const start = new Date(from + "T12:00:00Z");
  for (let i = 0; i < days; i++) {
    const date = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10);
    const closed = date === todayJM() && todayClosed;
    out.push(closed ? { date, available: false, closed: true } : { date, available: (takenBy.get(date) ?? 0) + people + holdFor(date) <= cap });
  }
  return out;
}

export async function live(date: string) {
  const capacity = await getCapacity();
  const [r] = await q<{ left: number; arrived: number; booked: number }>(
    `SELECT COALESCE(SUM(left_total),0)::int "left", COALESCE(SUM(admitted_total),0)::int arrived, COALESCE(SUM(people),0)::int booked
     FROM flow_ticket WHERE visit_date=$1 AND status='paid'`, [date]);
  const t = await taken(date);
  const here = await onBeach(date);
  const p = await phaseFor(date);
  const cb = await cbSettings();
  const cbB = await cbBooked(date);
  const hold = holdFrom(cb, cbB.units, cbB.family);
  return {
    date, capacity, today: todayJM(),
    onBeach: here,
    left: Math.max(0, r.arrived - here), // everyone who came in and isn't counted on the beach
    arrived: r.arrived, booked: r.booked,
    spotsLeft: Math.min(capacity, Math.max(0, capacity - t - hold)),
    cloudbeds: { on: cb.active, booked: cbB.people, units: cbB.units, hold },
    closed: p.phase !== "open", phase: p.phase, demoTime: p.demo, nowMinutes: p.minutes,
    minsToLastEntry: LAST_ENTRY - p.minutes, minsToClose: BEACH_CLOSE - p.minutes,
  };
}
