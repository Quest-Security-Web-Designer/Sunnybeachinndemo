/** All money is integer JMD. 1 credit = 1 JMD. */
const jmd = new Intl.NumberFormat("en-JM", { maximumFractionDigits: 0 });

/** "J$1,000"; negatives put a true minus before the symbol: "−J$1,000" (never "J$-1,000"). */
export function formatJmd(n: number): string {
  return n < 0 ? `−J$${jmd.format(-n)}` : `J$${jmd.format(n)}`;
}

/** Signed amount for adjustments: "+J$500", "−J$1,000", "J$0". */
export function formatJmdSigned(n: number): string {
  return n > 0 ? `+${formatJmd(n)}` : formatJmd(n);
}

/** "1 order", "3 orders"; pass the plural for irregular words. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-JM")} ${count === 1 ? one : many}`;
}

export function formatCredits(n: number): string {
  return `${jmd.format(n)} credits`;
}

export function formatUsdCents(cents: number | null | undefined): string {
  if (cents == null) return "";
  return `US$${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;
}

/** Seed / reprice helper: USD x rate, rounded to the nearest 10 JMD. */
export function usdCentsToJmd(cents: number, rate: number): number {
  return Math.round((cents / 100) * rate / 10) * 10;
}

export function isPositiveInt(n: unknown, max = 10_000_000): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= max;
}
