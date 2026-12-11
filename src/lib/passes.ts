import type { PassType } from "@prisma/client";
import type { Settings } from "./settings";
import { formatHhmm } from "./time";

/** Family Pass is a HARD cap of 4 people (also enforced by a DB CHECK constraint). */
export const FAMILY_MAX_PEOPLE = 4;
/** Sanity cap on a single online Beach Entry booking. */
export const BEACH_MAX_PER_BOOKING = 20;
/** Admin manual bookings (WhatsApp/email guest lists) may be larger than the online limit. */
export const MANUAL_MAX_PER_BOOKING = 50;

export const PASS_TYPES: PassType[] = ["FAMILY", "DAY", "BEACH"];

/** Clear, distinct names. "Beach Entry" is entry-only and must never be confused with the Single Day Pass. */
export const PASS_NAMES: Record<PassType, string> = {
  FAMILY: "Family Pass",
  DAY: "Single Day Pass",
  BEACH: "Beach Entry",
};

export const PASS_SLUGS: Record<PassType, string> = { FAMILY: "family", DAY: "day", BEACH: "beach-entry" };

export function passFromSlug(slug: string | null | undefined): PassType | null {
  const hit = (Object.entries(PASS_SLUGS) as [PassType, string][]).find(([, s]) => s === slug);
  return hit ? hit[0] : null;
}

export function passTagline(t: PassType, s: Settings): string {
  switch (t) {
    case "FAMILY":
      return `Up to ${FAMILY_MAX_PEOPLE} people · ${s.familyPassCredits.toLocaleString("en-JM")} shared credits`;
    case "DAY":
      return `1 person · ${s.dayPassCredits.toLocaleString("en-JM")} credits`;
    case "BEACH":
      return "Entry only · no credits";
  }
}

/**
 * Bullet list of what a pass includes (used on the site, checkout and the email).
 * `credits`: for an existing booking pass booking.creditsJmd, so the list matches what was actually loaded
 * even if the settings have changed since.
 */
export function passIncludes(t: PassType, s: Settings, credits?: number): string[] {
  const exp = formatHhmm(s.creditExpiryTime);
  const common = [
    "Beach access: private beach with loungers and the pier",
    "Tiled waterfront terrace, lobby lounge, games room (pool table) and the red-clay tennis court",
  ];
  switch (t) {
    case "FAMILY":
      return [
        `Entry for up to ${FAMILY_MAX_PEOPLE} people on your chosen date`,
        ...common,
        `${(credits ?? s.familyPassCredits).toLocaleString("en-JM")} credits on ONE shared account and ONE QR code`,
        "Spend credits at Marhaba, Club Inn Bar and Club Inn Night Club",
        "Wristbands for each member can be linked at the gate",
        `Credits expire at ${exp} on the day. Leftover credits are not refunded.`,
      ];
    case "DAY":
      return [
        "Entry for 1 person on your chosen date",
        ...common,
        `${(credits ?? s.dayPassCredits).toLocaleString("en-JM")} credits to spend at Marhaba, Club Inn Bar and Club Inn Night Club`,
        `Credits expire at ${exp} on the day. Leftover credits are not refunded.`,
      ];
    case "BEACH":
      return [
        "Entry only on your chosen date (no credits included)",
        ...common,
        "Pay at Marhaba and Club Inn by card, Lynk or cash. Credits can be added at any outlet.",
      ];
  }
}

export type QuoteInput = { passType: PassType; headcount?: number; adults?: number; children?: number };
export type Quote = { passType: PassType; headcount: number; adults: number; children: number; amountJmd: number; creditsJmd: number };

function int(n: unknown): number | null {
  const v = typeof n === "string" && n.trim() !== "" ? Number(n) : n;
  return typeof v === "number" && Number.isInteger(v) ? v : null;
}

/** Validate a pass request and compute the price + credits from current settings. Server is the source of truth. */
export function quotePass(s: Settings, input: QuoteInput, opts: { maxBeach?: number } = {}): { ok: true; quote: Quote } | { ok: false; error: string } {
  switch (input.passType) {
    case "FAMILY": {
      const h = int(input.headcount);
      if (h === null || h < 1) return { ok: false, error: "Choose how many people (1-4)." };
      if (h > FAMILY_MAX_PEOPLE) return { ok: false, error: `A Family Pass covers at most ${FAMILY_MAX_PEOPLE} people.` };
      return { ok: true, quote: { passType: "FAMILY", headcount: h, adults: 0, children: 0, amountJmd: s.familyPassPriceJmd, creditsJmd: s.familyPassCredits } };
    }
    case "DAY": {
      const h = input.headcount === undefined ? 1 : int(input.headcount);
      if (h !== 1) return { ok: false, error: "A Single Day Pass is for 1 person." };
      return { ok: true, quote: { passType: "DAY", headcount: 1, adults: 0, children: 0, amountJmd: s.dayPassPriceJmd, creditsJmd: s.dayPassCredits } };
    }
    case "BEACH": {
      const a = int(input.adults ?? 0);
      const c = int(input.children ?? 0);
      if (a === null || c === null || a < 0 || c < 0) return { ok: false, error: "Enter the number of people aged 12+ and under 12." };
      if (a < 1) return { ok: false, error: "At least one person aged 12+ is required." };
      const max = opts.maxBeach ?? BEACH_MAX_PER_BOOKING;
      if (a + c > max) return { ok: false, error: opts.maxBeach === undefined ? `Book at most ${max} people at once. WhatsApp us for larger groups.` : `At most ${max} people per booking. Split larger groups into several bookings.` };
      return {
        ok: true,
        quote: { passType: "BEACH", headcount: a + c, adults: a, children: c, amountJmd: a * s.beachAdultPriceJmd + c * s.beachChildPriceJmd, creditsJmd: 0 },
      };
    }
    default:
      return { ok: false, error: "Unknown pass." };
  }
}
