import { test } from "node:test";
import assert from "node:assert/strict";
import type { Settings } from "@prisma/client";
import { FAMILY_MAX_PEOPLE, PASS_NAMES, passIncludes, quotePass } from "../src/lib/passes";

const S = {
  id: 1,
  familyPassPriceJmd: 9000,
  familyPassCredits: 9000,
  dayPassPriceJmd: 12000,
  dayPassCredits: 12000,
  beachAdultPriceJmd: 2500,
  beachChildPriceJmd: 1500,
  dailyCapacity: 200,
  creditExpiryTime: "17:00",
  usdToJmdRate: 160,
  enabledProviders: ["wipay", "lynk"],
  holdMinutes: 15,
  bookingWindowDays: 60,
  updatedAt: new Date(),
  updatedById: null,
} satisfies Settings;

test("pass names are clear and distinct (never 'Beach Pass')", () => {
  assert.deepEqual(PASS_NAMES, { FAMILY: "Family Pass", DAY: "Single Day Pass", BEACH: "Beach Entry" });
});

test("Family Pass: 1-4 people, flat price, one shared credit pot", () => {
  assert.equal(FAMILY_MAX_PEOPLE, 4);
  for (const h of [1, 2, 3, 4]) {
    const q = quotePass(S, { passType: "FAMILY", headcount: h });
    assert.ok(q.ok, `headcount ${h}`);
    assert.deepEqual(q.ok && { h: q.quote.headcount, amount: q.quote.amountJmd, credits: q.quote.creditsJmd }, { h, amount: 9000, credits: 9000 });
  }
});

test("Family Pass: 5 or more, 0, negative, fractional or missing headcount is rejected", () => {
  for (const h of [5, 6, 100, 0, -1, 2.5, undefined, NaN]) {
    const q = quotePass(S, { passType: "FAMILY", headcount: h as number });
    assert.equal(q.ok, false, `headcount ${h}`);
  }
  const five = quotePass(S, { passType: "FAMILY", headcount: 5 });
  assert.ok(!five.ok && /at most 4/.test(five.error));
});

test("Single Day Pass: exactly 1 person, 12,000 + 12,000 credits", () => {
  const q = quotePass(S, { passType: "DAY" });
  assert.ok(q.ok && q.quote.headcount === 1 && q.quote.amountJmd === 12000 && q.quote.creditsJmd === 12000);
  assert.ok(quotePass(S, { passType: "DAY", headcount: 1 }).ok);
  assert.equal(quotePass(S, { passType: "DAY", headcount: 2 }).ok, false);
  assert.equal(quotePass(S, { passType: "DAY", headcount: 0 }).ok, false);
});

test("Beach Entry: adults x 2,500 + children x 1,500, entry only (0 credits)", () => {
  const q = quotePass(S, { passType: "BEACH", adults: 2, children: 3 });
  assert.ok(q.ok);
  assert.deepEqual(q.ok && q.quote, { passType: "BEACH", headcount: 5, adults: 2, children: 3, amountJmd: 2 * 2500 + 3 * 1500, creditsJmd: 0 });
  const solo = quotePass(S, { passType: "BEACH", adults: 1 });
  assert.ok(solo.ok && solo.quote.amountJmd === 2500 && solo.quote.headcount === 1);
});

test("Beach Entry: needs an adult, rejects negatives and oversize groups", () => {
  assert.equal(quotePass(S, { passType: "BEACH", adults: 0, children: 2 }).ok, false);
  assert.equal(quotePass(S, { passType: "BEACH", adults: -1, children: 2 }).ok, false);
  assert.equal(quotePass(S, { passType: "BEACH", adults: 1, children: -1 }).ok, false);
  assert.equal(quotePass(S, { passType: "BEACH", adults: 15, children: 6 }).ok, false);
});

test("prices come from settings (editable by super_admin)", () => {
  const s2 = { ...S, familyPassPriceJmd: 9500, familyPassCredits: 8000, beachChildPriceJmd: 1000 };
  const f = quotePass(s2, { passType: "FAMILY", headcount: 3 });
  assert.ok(f.ok && f.quote.amountJmd === 9500 && f.quote.creditsJmd === 8000);
  const b = quotePass(s2, { passType: "BEACH", adults: 1, children: 1 });
  assert.ok(b.ok && b.quote.amountJmd === 3500);
});

test("unknown pass type is rejected", () => {
  assert.equal(quotePass(S, { passType: "VIP" as never }).ok, false);
});

test("passIncludes states the expiry time and the no-credits rule for Beach Entry", () => {
  assert.ok(passIncludes("FAMILY", S).some((l) => l.includes("5:00 PM")));
  assert.ok(passIncludes("DAY", S).some((l) => l.includes("12,000")));
  assert.ok(passIncludes("BEACH", S).some((l) => /no credits/i.test(l)));
});
