export type PassKey = "entry" | "day" | "family";

export type Item = { key: string; label: string };
export const ITEMS: Record<string, string> = {
  chair: "Beach chair",
  umbrella: "Umbrella",
  small_plate: "Small plate",
  drink: "Drink",
  extra_chair: "Extra chair",
};

export const ADULT_ENTRY = 2500;
export const CHILD_ENTRY = 1500;
export const DAY_PASS = 7500;
export const FAMILY_PASS = 9000;
export const EXTRA_CHAIR = 600;
export const CAPACITY = 200;

export const PASSES: Record<PassKey, { name: string; blurb: string; price: string; includes: string[] }> = {
  entry: {
    name: "Beach Entry",
    blurb: "Entry to the beach only. Food, drinks and chairs are paid on the day.",
    price: "J$2,500 adult · J$1,500 child",
    includes: [],
  },
  day: {
    name: "Beach Day Pass",
    blurb: "Per person: a chair, an umbrella, a small plate and a drink.",
    price: "J$7,500 per person",
    includes: ["1 beach chair", "1 umbrella", "1 small plate", "1 drink"],
  },
  family: {
    name: "Beach Family",
    blurb: "Entry for 3–4 people with 2 beach chairs.",
    price: "J$9,000 for 3–4 people",
    includes: ["2 beach chairs"],
  },
};

export type Order = {
  pass: PassKey;
  adults: number;
  children: number;
  extraChairs: number;
};

/** Server-side pricing. Returns null if the order breaks a rule. */
export function quote(o: Order): { total: number; people: number; items: Record<string, number>; lines: string[] } | null {
  const ints = [o.adults, o.children, o.extraChairs];
  if (ints.some((n) => !Number.isInteger(n) || n < 0 || n > 50)) return null;
  const items: Record<string, number> = {};
  const lines: string[] = [];
  let total = 0;
  let people = 0;
  if (o.pass === "entry") {
    if (o.adults < 1) return null; // a child needs an adult
    people = o.adults + o.children;
    total = o.adults * ADULT_ENTRY + o.children * CHILD_ENTRY;
    lines.push(`${o.adults} × Adult entry @ J$2,500`);
    if (o.children) lines.push(`${o.children} × Child entry @ J$1,500`);
  } else if (o.pass === "day") {
    people = o.adults + o.children;
    if (people < 1) return null;
    total = people * DAY_PASS;
    items.chair = people;
    items.umbrella = people;
    items.small_plate = people;
    items.drink = people;
    lines.push(`${people} × Beach Day Pass @ J$7,500`);
  } else if (o.pass === "family") {
    people = o.adults + o.children;
    if (people < 3 || people > 4 || o.adults < 1) return null;
    total = FAMILY_PASS;
    items.chair = 2;
    lines.push(`Beach Family (${people} people) @ J$9,000`);
  } else return null;
  if (o.extraChairs) {
    if (o.extraChairs > 10) return null;
    items.extra_chair = o.extraChairs;
    total += o.extraChairs * EXTRA_CHAIR;
    lines.push(`${o.extraChairs} × Extra chair @ J$600`);
  }
  return { total, people, items, lines };
}

export const jmd = (n: number) => "J$" + n.toLocaleString("en-US");

export function todayJM(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Jamaica" });
}
