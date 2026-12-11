export type PassKey = "entry" | "day" | "family";

export const ITEMS: Record<string, string> = {
  chair: "Beach chair",
  umbrella: "Umbrella",
  small_plate: "Small plate",
  drink: "Drink",
  extra_chair: "Extra chair",
};

/** Prices are charged in USD, stored in cents. */
export const CURRENCY = "usd";
export const ADULT_ENTRY = 1600;
export const CHILD_ENTRY = 1000;
export const DAY_PASS = 4800;
export const FAMILY_PASS = 5800;
export const EXTRA_CHAIR = 400;

/** J$ shown next to each USD price (display only; the card is charged in USD). Original J$ prices, unchanged. */
const JMD_FOR: Record<number, number> = { [ADULT_ENTRY]: 2500, [CHILD_ENTRY]: 1500, [DAY_PASS]: 7500, [FAMILY_PASS]: 9000, [EXTRA_CHAIR]: 600 };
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

export const PASSES: Record<PassKey, { name: string; blurb: string; price: string; includes: string[] }> = {
  entry: {
    name: "Beach Entry",
    blurb: "Entry to the beach only. Food, drinks and chairs are paid on the day.",
    price: `${price(ADULT_ENTRY)} adult · ${price(CHILD_ENTRY)} child`,
    includes: [],
  },
  day: {
    name: "Beach Day Pass",
    blurb: "Per person: a chair, an umbrella, a small plate and a drink.",
    price: `${price(DAY_PASS)} per person`,
    includes: ["1 beach chair", "1 umbrella", "1 small plate", "1 drink"],
  },
  family: {
    name: "Beach Family",
    blurb: "Entry for 3–4 people with 2 beach chairs.",
    price: `${price(FAMILY_PASS)} for 3–4 people`,
    includes: ["2 beach chairs"],
  },
};

export type Order = { pass: PassKey; adults: number; children: number; extraChairs: number };
export type LineItem = { name: string; unit: number; qty: number };

/** Server-side pricing. Returns null if the order breaks a rule. */
export function quote(o: Order): { total: number; people: number; items: Record<string, number>; lines: string[]; lineItems: LineItem[] } | null {
  const ints = [o.adults, o.children, o.extraChairs];
  if (ints.some((n) => !Number.isInteger(n) || n < 0 || n > 50)) return null;
  const items: Record<string, number> = {};
  const lineItems: LineItem[] = [];
  let people = 0;
  if (o.pass === "entry") {
    if (o.adults < 1) return null; // a child needs an adult
    people = o.adults + o.children;
    lineItems.push({ name: "Beach Entry — adult", unit: ADULT_ENTRY, qty: o.adults });
    if (o.children) lineItems.push({ name: "Beach Entry — child", unit: CHILD_ENTRY, qty: o.children });
  } else if (o.pass === "day") {
    people = o.adults + o.children;
    if (people < 1 || people > 10) return null;
    items.chair = people;
    items.umbrella = people;
    items.small_plate = people;
    items.drink = people;
    lineItems.push({ name: "Beach Day Pass (chair, umbrella, small plate, drink)", unit: DAY_PASS, qty: people });
  } else if (o.pass === "family") {
    people = o.adults + o.children;
    if (people < 3 || people > 4 || o.adults < 1) return null;
    items.chair = 2;
    lineItems.push({ name: `Beach Family (${people} people, 2 chairs)`, unit: FAMILY_PASS, qty: 1 });
  } else return null;
  if (people > 20) return null;
  if (o.extraChairs) {
    if (o.extraChairs > 10) return null;
    items.extra_chair = o.extraChairs;
    lineItems.push({ name: "Extra chair", unit: EXTRA_CHAIR, qty: o.extraChairs });
  }
  const total = lineItems.reduce((s, l) => s + l.unit * l.qty, 0);
  const lines = lineItems.map((l) => `${l.qty} × ${l.name} @ ${price(l.unit)}`);
  return { total, people, items, lines, lineItems };
}

export function todayJM(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Jamaica" });
}
