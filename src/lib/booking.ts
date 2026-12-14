import { PASSES, type PassKey } from "./passes";

/**
 * Hand-off to the hotel's Cloudbeds booking engine, which takes the payment (same as for rooms).
 * Our site never charges the guest and never creates a ticket here: tickets come from the Cloudbeds import
 * once the reservation exists (and are only issued once Cloudbeds shows it fully paid).
 */
export const ENGINE_BASE = "https://us2.cloudbeds.com/reservation/9TzmQ4";
/** Cloudbeds "Day Pass" room type (17 units a day, 1 guest per unit). */
export const DAY_PASS_ROOM_TYPE = "304674760831104";

export const addDays = (d: string, n: number) => new Date(new Date(d + "T12:00:00Z").getTime() + n * 86400000).toISOString().slice(0, 10);

/**
 * Cloudbeds "Day Pass" accommodation abbreviation. With room_type the booking engine opens with the Day Pass
 * card first instead of below the All Inclusive rooms (checked on the live booking page, 14 Dec 2026).
 */
export const DAY_PASS_ABBR = "DAY";

/**
 * Cloudbeds' internal (private) rate plan name of each package (Rate Plans & Packages → "Rate Plan Name
 * (Private)", case-sensitive). With room_type + rate_plan the booking engine shows only that package, so the
 * guest just taps Add (checked for all three on the live booking page, 14 Dec 2026). If a name is renamed in
 * Cloudbeds, update it here; a pass without a name still opens on the Day Pass card.
 */
export const RATE_PLAN_NAME: Partial<Record<PassKey, string>> = {
  entry: "Beach Escape Day Pass",
  day: "Sunny Experience Day Pass",
  family: "Family Escape Day Pass",
};

/**
 * Booking-engine link with the visit date and the guest's package preselected. A Day Pass is a one-night
 * stay in Cloudbeds terms, so check-out is the next day. adults=1: each Day Pass unit takes one guest.
 */
export function engineUrl(date: string, pass: PassKey): string {
  const p = new URLSearchParams({ checkin: date, checkout: addDays(date, 1), adults: "1", kids: "0", currency: "usd", room_type: DAY_PASS_ABBR });
  const plan = RATE_PLAN_NAME[pass];
  if (plan) p.set("rate_plan", plan);
  return `${ENGINE_BASE}?${p.toString()}`;
}

/** What the guest picks on the Cloudbeds page: Day Pass → package × quantity. */
export function engineChoice(pass: PassKey, people: number): { pkg: string; qty: number; line: string } {
  const pkg = PASSES[pass].cbPackage;
  const qty = pass === "family" ? 1 : people;
  return { pkg, qty, line: `Day Pass → ${pkg}, quantity ${qty}` };
}
