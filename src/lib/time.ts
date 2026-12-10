import { fromZonedTime } from "date-fns-tz";

/** All business dates are calendar dates in Jamaica (UTC-5, no DST). */
export const TZ = "America/Jamaica";

const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

/** 'YYYY-MM-DD' for the given instant, in Jamaica. */
export function jmDateString(d: Date = new Date()): string {
  return ymd.format(d);
}

export function isDateString(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Prisma @db.Date columns are UTC-midnight Date objects. */
export function dateToDb(s: string): Date {
  if (!isDateString(s)) throw new Error(`Invalid date ${s}`);
  return new Date(s + "T00:00:00.000Z");
}

export function dbToDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(s: string, n: number): string {
  const d = dateToDb(s);
  d.setUTCDate(d.getUTCDate() + n);
  return dbToDate(d);
}

/** The instant at which local Jamaica wall-clock time `hhmm` occurs on `date`. */
export function jmInstant(date: string, hhmm: string): Date {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) throw new Error(`Invalid time ${hhmm}`);
  return fromZonedTime(`${date}T${hhmm}:00`, TZ);
}

/** Credits for `visitDate` expire at this instant. */
export function creditExpiryInstant(visitDate: string, expiryTime: string): Date {
  return jmInstant(visitDate, expiryTime);
}

/** "Saturday, 12 December 2026" */
export function formatJmDate(s: string, opts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" }): string {
  return new Intl.DateTimeFormat("en-JM", { ...opts, timeZone: "UTC" }).format(dateToDb(s));
}

/** "4:52 PM" in Jamaica */
export function formatJmTime(d: Date): string {
  return new Intl.DateTimeFormat("en-JM", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(d);
}

/** "12 Dec 2026, 4:52 PM" in Jamaica */
export function formatJmDateTime(d: Date): string {
  return new Intl.DateTimeFormat("en-JM", { timeZone: TZ, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
}

/** "17:00" -> "5:00 PM" */
export function formatHhmm(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}
