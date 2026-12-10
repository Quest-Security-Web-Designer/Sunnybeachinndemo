import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { CapacityError, startCheckout, type CheckoutInput } from "../src/lib/bookings";
import { availabilityRange, peopleOn } from "../src/lib/capacity";
import { addDays } from "../src/lib/time";
import { makeBooking, prisma, resetDb, seedFixture, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
after(() => prisma.$disconnect());

const buyer = (i: number, extra: Partial<CheckoutInput> = {}): CheckoutInput => ({
  passType: "DAY",
  visitDate: "",
  name: `Racer ${i}`,
  email: `racer${i}@example.com`,
  phone: "876-555-0101",
  provider: "wipay",
  ...extra,
});

async function race(date: string, inputs: CheckoutInput[]) {
  const results = await Promise.allSettled(inputs.map((i) => startCheckout({ ...i, visitDate: date })));
  const ok = results.filter((r) => r.status === "fulfilled").length;
  const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  for (const r of rejected) assert.ok(r.reason instanceof CapacityError, `unexpected error: ${r.reason}`);
  return { ok, rejected: rejected.length };
}

test("10 concurrent buyers for the last 4 spots: exactly 4 get through, cap never exceeded", async () => {
  await prisma.settings.update({ where: { id: 1 }, data: { dailyCapacity: 10 } });
  const date = addDays(fx.today, 3);
  await makeBooking(fx, { passType: "BEACH", adults: 6, date }); // 6 of 10 taken
  assert.equal(await peopleOn(date), 6);

  const { ok, rejected } = await race(date, Array.from({ length: 10 }, (_, i) => buyer(i)));
  assert.equal(ok, 4);
  assert.equal(rejected, 6);
  assert.equal(await peopleOn(date), 10);
  const [day] = await availabilityRange(date, 1, 10);
  assert.deepEqual([day.booked, day.remaining, day.full], [10, 0, true]);
});

test("concurrent Family Passes (3 people each) for 4 spots: only one fits", async () => {
  await prisma.settings.update({ where: { id: 1 }, data: { dailyCapacity: 10 } });
  const date = addDays(fx.today, 4);
  await makeBooking(fx, { passType: "BEACH", adults: 6, date });
  const { ok } = await race(date, Array.from({ length: 8 }, (_, i) => buyer(100 + i, { passType: "FAMILY", headcount: 3 })));
  assert.equal(ok, 1);
  assert.equal(await peopleOn(date), 9);
});

test("mixed concurrent sizes never overshoot the cap", async () => {
  await prisma.settings.update({ where: { id: 1 }, data: { dailyCapacity: 12 } });
  const date = addDays(fx.today, 5);
  const inputs = Array.from({ length: 12 }, (_, i) =>
    i % 3 === 0 ? buyer(200 + i, { passType: "FAMILY", headcount: 4 }) : i % 3 === 1 ? buyer(200 + i, { passType: "BEACH", adults: 1, children: 1 }) : buyer(200 + i),
  );
  await race(date, inputs);
  const booked = await peopleOn(date);
  assert.ok(booked <= 12, `booked ${booked} > 12`);
  assert.ok(booked >= 9, `capacity was left unused (${booked})`); // some combination must have filled most spots
});

test("expired payment holds free their spots; confirmed manual bookings count", async () => {
  await prisma.settings.update({ where: { id: 1 }, data: { dailyCapacity: 5 } });
  const date = addDays(fx.today, 6);
  await race(date, Array.from({ length: 5 }, (_, i) => buyer(300 + i)));
  assert.equal(await peopleOn(date), 5);
  await assert.rejects(startCheckout(buyer(399, { visitDate: date })), CapacityError);
  await assert.rejects(makeBooking(fx, { passType: "DAY", date }), CapacityError, "manual bookings respect the cap too");
  // Let every hold lapse: they stop counting.
  await prisma.booking.updateMany({ where: { visitDate: new Date(date + "T00:00:00Z"), status: "pending_payment" }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
  assert.equal(await peopleOn(date), 0);
  await startCheckout(buyer(398, { visitDate: date }));
  assert.equal(await peopleOn(date), 1);
});
