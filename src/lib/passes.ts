export type PassKey = "entry" | "day" | "family";

export const ITEMS: Record<string, string> = {
  chair: "Lounger",
  umbrella: "Umbrella",
  small_plate: "Small plate",
  drink: "Drink",
  // Legacy only: the extra-lounger add-on is discontinued; kept so guests who already paid can still collect it.
  extra_chair: "Extra lounger (already paid)",
};

/** Prices are in USD, stored in cents. Payment is taken by the hotel's Cloudbeds booking engine. */
export const CURRENCY = "usd";
/** Beach Entry: everyone pays the same, children included (no child price). */
export const ADULT_ENTRY = 1600;
export const ENTRY = ADULT_ENTRY;
export const DAY_PASS = 4800;
export const FAMILY_PASS = 5800;

/** J$ shown next to each USD price (display only). Original J$ prices, unchanged. */
const JMD_FOR: Record<number, number> = { [ENTRY]: 2500, [DAY_PASS]: 7500, [FAMILY_PASS]: 9000 };
const jmdOf = (cents: number) => JMD_FOR[cents] ?? Math.round((cents / 100) * 156.25 / 10) * 10;

export const usd = (cents: number) => "US$" + (cents % 100 === 0 ? (cents / 100).toLocaleString("en-US") : (cents / 100).toFixed(2));
const jmdFmt = (n: number) => "J$" + n.toLocaleString("en-US");
/** "US$16 (J$2,500)" for a single unit price. */
export const price = (cents: number) => `${usd(cents)} (${jmdFmt(jmdOf(cents))})`;
/** J$ figure for a set of line items: sum of the original J$ prices. */
export const jmdSum = (lines: LineItem[]) => lines.reduce((s, l) => s + jmdOf(l.unit) * l.qty, 0);
export const jmdTotal = (lines: LineItem[]) => jmdFmt(jmdSum(lines));
export { jmdFmt };
/** Old test rows were stored in whole J$. */
export const money = (total: number, currency: string, jmd?: number | null) => (currency === "jmd" ? jmdFmt(total) : jmd ? `${usd(total)} (${jmdFmt(jmd)})` : usd(total));

/** Most people one booking can take for Entry / Day Pass (Cloudbeds has 17 Day Pass units a day, 1 guest each). */
export const MAX_PEOPLE = 17;

export const PASSES: Record<PassKey, { name: string; blurb: string; price: string; includes: string[]; cbPackage: string }> = {
  entry: {
    name: "Beach Entry",
    blurb: "Entry to the beach. Food and drinks are paid on the day.",
    price: `${price(ENTRY)} per person, children too`,
    includes: [],
    cbPackage: "Beach Escape",
  },
  day: {
    name: "Beach Day Pass",
    blurb: "Per person: a lounger, an umbrella, a small plate and a drink.",
    price: `${price(DAY_PASS)} per person`,
    includes: ["1 lounger", "1 umbrella", "1 small plate", "1 drink"],
    cbPackage: "Sunny Experience",
  },
  family: {
    name: "Beach Family",
    blurb: "Entry for 3–4 people with 2 loungers.",
    price: `${price(FAMILY_PASS)} for 3–4 people`,
    includes: ["2 loungers"],
    cbPackage: "Family Escape",
  },
};

export type Order = { pass: PassKey; adults: number; children: number };
export type LineItem = { name: string; unit: number; qty: number };

/** Server-side pricing. Returns null if the order breaks a rule. */
export function quote(o: Order): { total: number; people: number; items: Record<string, number>; lines: string[]; lineItems: LineItem[] } | null {
  const ints = [o.adults, o.children];
  if (ints.some((n) => !Number.isInteger(n) || n < 0 || n > 50)) return null;
  const items: Record<string, number> = {};
  const lineItems: LineItem[] = [];
  const people = o.adults + o.children;
  if (o.pass === "entry") {
    if (people < 1) return null;
    lineItems.push({ name: "Beach Entry", unit: ENTRY, qty: people }); // same price for children
  } else if (o.pass === "day") {
    if (people < 1) return null;
    items.chair = people;
    items.umbrella = people;
    items.small_plate = people;
    items.drink = people;
    lineItems.push({ name: "Beach Day Pass (lounger, umbrella, small plate, drink)", unit: DAY_PASS, qty: people });
  } else if (o.pass === "family") {
    if (people < 3 || people > 4) return null;
    items.chair = 2;
    lineItems.push({ name: `Beach Family (${people} people, 2 loungers)`, unit: FAMILY_PASS, qty: 1 });
  } else return null;
  if (people > 20) return null;
  const total = lineItems.reduce((s, l) => s + l.unit * l.qty, 0);
  const lines = lineItems.map((l) => `${l.qty} × ${l.name} @ ${price(l.unit)}`);
  return { total, people, items, lines, lineItems };
}

/**
 * The patron booking form: pass + number of people (Entry / Day Pass: 1–17, one Cloudbeds unit each;
 * Family: 3–4 people on ONE Family Escape unit). Returns null when not allowed.
 */
export function booking(pass: PassKey, people: number): { people: number; units: number; total: number; jmd: number; lineItems: LineItem[] } | null {
  if (!Number.isInteger(people)) return null;
  if (pass === "family" ? people < 3 || people > 4 : people < 1 || people > MAX_PEOPLE) return null;
  const qq = quote({ pass, adults: people, children: 0 });
  if (!qq) return null;
  return { people, units: pass === "family" ? 1 : people, total: qq.total, jmd: jmdSum(qq.lineItems), lineItems: qq.lineItems };
}

export function todayJM(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Jamaica" });
}
