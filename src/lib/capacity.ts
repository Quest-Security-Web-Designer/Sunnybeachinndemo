import type { PoolClient } from "pg";
import { q } from "./db";
import { todayJM } from "./passes";

export const CLOSE_HOUR = 16; // booking & entry close 4 PM; beach closes 5 PM

export function nowHourJM(): number {
  return Number(new Date().toLocaleString("en-US", { timeZone: "America/Jamaica", hour: "numeric", hour12: false })) % 24;
}
export function closedForToday(date: string): boolean {
  return date === todayJM() && nowHourJM() >= CLOSE_HOUR;
}

type Runner = { query: PoolClient["query"] } | null;
async function run<T>(c: Runner, sql: string, p: unknown[]): Promise<T[]> {
  if (c) return (await c.query(sql, p)).rows as T[];
  return q<T>(sql, p);
}

export async function getCapacity(c: Runner = null): Promise<number> {
  const [r] = await run<{ value: string }>(c, `SELECT value FROM flow_setting WHERE key='capacity'`, []);
  const n = Number(r?.value);
  return Number.isInteger(n) && n > 0 ? n : 200;
}

/** Spots held for a date: everyone on paid tickets (and fresh unpaid holds) minus people who have left. */
export async function taken(date: string, c: Runner = null, excludeId?: string): Promise<number> {
  const [r] = await run<{ n: number }>(c,
    `SELECT COALESCE(SUM(people - left_total),0)::int AS n FROM flow_ticket
     WHERE visit_date=$1 AND id <> $2 AND (status='paid' OR (status='pending' AND created_at > now() - interval '15 minutes'))`,
    [date, excludeId ?? ""]);
  return r.n;
}

export async function live(date: string) {
  const capacity = await getCapacity();
  const [r] = await q<{ inside: number; left: number; arrived: number; booked: number }>(
    `SELECT COALESCE(SUM(inside),0)::int inside, COALESCE(SUM(left_total),0)::int "left", COALESCE(SUM(admitted_total),0)::int arrived, COALESCE(SUM(people),0)::int booked
     FROM flow_ticket WHERE visit_date=$1 AND status='paid'`, [date]);
  const t = await taken(date);
  return { date, capacity, onBeach: r.inside, left: r.left, arrived: r.arrived, booked: r.booked, spotsLeft: Math.max(0, capacity - t), closed: closedForToday(date), today: todayJM() };
}
