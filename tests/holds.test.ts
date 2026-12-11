import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { HoldsBusyError, heldHeadsCap, startCheckout, type CheckoutInput } from "../src/lib/bookings";
import { peopleOn } from "../src/lib/capacity";
import { POST as checkout } from "../src/app/api/checkout/route";
import { addDays } from "../src/lib/time";
import { makeBooking, prisma, resetDb, seedFixture, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
after(() => prisma.$disconnect());

let n = 0;
const holder = (date: string, extra: Partial<CheckoutInput> = {}): CheckoutInput => ({
  passType: "BEACH",
  adults: 20,
  visitDate: date,
  name: "Throwaway Holder",
  email: `throwaway${++n}@example.com`,
  phone: `876 555 ${String(2000 + n)}`,
  provider: "lynk",
  ...extra,
});

test("unpaid holds for one date can't exceed the held-heads cap (25% of capacity); paid capacity is unaffected", async () => {
  const date = addDays(fx.today, 10);
  assert.equal(heldHeadsCap(200), 50);
  await startCheckout(holder(date));
  await startCheckout(holder(date));
  await startCheckout(holder(date, { adults: 10 })); // 50 held: exactly at the cap
  await assert.rejects(startCheckout(holder(date, { adults: 1 })), (e: unknown) => e instanceof HoldsBusyError && /Lots of people are booking this day/.test(e.message));
  // Confirmed (paid / guest-list) bookings still fill the rest of the day.
  for (let i = 0; i < 3; i++) await makeBooking(fx, { passType: "BEACH", adults: 50, date });
  assert.equal(await peopleOn(date), 200);
  // Once holds lapse they stop counting against the cap.
  await prisma.booking.updateMany({ where: { visitDate: new Date(date + "T00:00:00Z"), status: "pending_payment" }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
  const ok = await startCheckout(holder(date, { adults: 5 }));
  assert.ok(ok.bookingRef);
});

test("shared Wi-Fi: 10 families checking out from one IP for the same date all succeed; spoofed x-real-ip doesn't help the 11th", async () => {
  const date = addDays(fx.today, 11);
  const req = (i: number, spoof?: string) =>
    new Request("http://localhost:3000/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.50", ...(spoof ? { "x-real-ip": spoof } : {}) },
      body: JSON.stringify({ pass: "family", visitDate: date, headcount: 2, name: `Family ${i}`, email: `fam${i}@example.com`, phone: `876 555 3${String(100 + i)}`, provider: "wipay" }),
    });
  const prev = process.env.VERCEL;
  delete process.env.VERCEL;
  try {
    for (let i = 0; i < 10; i++) {
      const r = await checkout(req(i));
      assert.equal(r.status, 200, `family ${i + 1}: ${await r.clone().text()}`);
    }
    const r11 = await checkout(req(11, "198.51.100.77"));
    assert.equal(r11.status, 429);
  } finally {
    if (prev !== undefined) process.env.VERCEL = prev;
  }
});
