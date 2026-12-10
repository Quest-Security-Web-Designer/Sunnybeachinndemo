/** Client-safe calendar-date helpers ('YYYY-MM-DD' strings, no time zones involved). */
function d(s: string): Date {
  return new Date(s + "T00:00:00Z");
}
function s(x: Date): string {
  return x.toISOString().slice(0, 10);
}

export function addDaysStr(date: string, n: number): string {
  const x = d(date);
  x.setUTCDate(x.getUTCDate() + n);
  return s(x);
}

export function monthStart(date: string): string {
  return date.slice(0, 8) + "01";
}

export function shiftMonth(month: string, n: number): string {
  const x = d(monthStart(month));
  x.setUTCMonth(x.getUTCMonth() + n);
  return s(x);
}

/** Cells for a Sunday-first month grid; null = padding. */
export function monthGrid(month: string): (string | null)[] {
  const first = d(monthStart(month));
  const pad = first.getUTCDay();
  const out: (string | null)[] = Array(pad).fill(null);
  const next = shiftMonth(month, 1);
  for (let x = monthStart(month); x < next; x = addDaysStr(x, 1)) out.push(x);
  while (out.length % 7) out.push(null);
  return out;
}

export function monthLabel(month: string): string {
  return new Intl.DateTimeFormat("en-JM", { month: "long", year: "numeric", timeZone: "UTC" }).format(d(month));
}

export function formatLongDate(date: string): string {
  return new Intl.DateTimeFormat("en-JM", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d(date));
}
