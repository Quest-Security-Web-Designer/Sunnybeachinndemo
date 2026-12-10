/** All money is integer JMD. 1 credit = 1 JMD. */
const jmd = new Intl.NumberFormat("en-JM", { maximumFractionDigits: 0 });

export function formatJmd(n: number): string {
  return `J$${jmd.format(n)}`;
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
