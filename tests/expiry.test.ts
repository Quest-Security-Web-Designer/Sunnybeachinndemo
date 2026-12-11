import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { runCreditExpiry } from "../src/lib/expiry";
import { appendLedger, getBalance } from "../src/lib/ledger";
import { resolveScan } from "../src/lib/scan";
import { adjustCredits, recordSale, refundOrder, topUp } from "../src/lib/sales";
import { addDays } from "../src/lib/time";
import { device, makeBooking, prisma, resetDb, seedFixture, setExpiryTime, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
beforeEach(() => setExpiryTime("23:59"));
after(() => prisma.$disconnect());

test("before the expiry time nothing of today's is expired; a future visit is never touched", async () => {
  const today = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  const future = await makeBooking(fx, { passType: "DAY", date: addDays(fx.today, 2) });
  const r = await runCreditExpiry();
  assert.equal(r.ranForToday, false);
  assert.equal(await getBalance(today.account.id), 9000);
  assert.equal(await getBalance(future.account.id), 12000);
});

test("after the expiry time: ONE expiry entry for the leftover balance; running again is a no-op", async () => {
  const { account } = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  const future = await makeBooking(fx, { passType: "DAY", date: addDays(fx.today, 2) });
  await setExpiryTime("00:00");
  const first = await runCreditExpiry();
  assert.equal(first.ranForToday, true);
  assert.ok(first.expiredAccounts >= 1 && first.expiredCredits >= 9000);
  assert.equal(await getBalance(account.id), 0);
  const entries = await prisma.ledgerEntry.findMany({ where: { accountId: account.id, type: "expiry" } });
  assert.deepEqual(entries.map((e) => [e.amount, e.dedupeKey]), [[-9000, `expiry:${account.id}`]]);

  const second = await runCreditExpiry();
  assert.deepEqual([second.expiredAccounts, second.expiredCredits], [0, 0]);
  assert.equal(await prisma.ledgerEntry.count({ where: { accountId: account.id, type: "expiry" } }), 1);
  assert.equal(await getBalance(future.account.id), 12000, "future bookings keep their credits");
});

test("concurrent expiry runs (cron + demo button) still write one entry per account", async () => {
  const a = await makeBooking(fx, { passType: "DAY", checkIn: true });
  const b = await makeBooking(fx, { passType: "FAMILY", headcount: 4, checkIn: true });
  const results = await Promise.all(Array.from({ length: 5 }, () => runCreditExpiry({ force: true })));
  const total = results.reduce((s, r) => s + r.expiredCredits, 0);
  assert.equal(total, 12000 + 9000);
  for (const acct of [a.account, b.account]) {
    assert.equal(await prisma.ledgerEntry.count({ where: { accountId: acct.id, type: "expiry" } }), 1);
    assert.equal(await getBalance(acct.id), 0);
  }
});

test("past visit dates: leftover credits expire and the account is marked expired", async () => {
  const { account, booking } = await makeBooking(fx, { passType: "DAY", date: addDays(fx.today, 1) });
  // Pretend the visit was yesterday (Booking/Account rows are not part of the append-only ledger).
  const yesterday = new Date(addDays(fx.today, -1) + "T00:00:00Z");
  await prisma.booking.update({ where: { id: booking.id }, data: { visitDate: yesterday } });
  await prisma.account.update({ where: { id: account.id }, data: { visitDate: yesterday } });
  const r = await runCreditExpiry();
  assert.ok(r.accountsMarkedExpired >= 1);
  assert.equal(await getBalance(account.id), 0);
  assert.equal((await prisma.account.findUniqueOrThrow({ where: { id: account.id } })).status, "expired");
});

test("after a (forced) expiry the account is credits-expired for the rest of the day: no top-ups, no credit sales", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  await runCreditExpiry({ force: true }); // demo "Run 5 PM expiry now" before 5 PM
  assert.equal(await getBalance(account.id), 0);
  const look = await resolveScan(qr, { action: "pos_lookup", staffId: fx.marhabaStaff.id, deviceId: device() });
  assert.ok(look.ok && look.account.creditsExpired);
  const t = await topUp({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, scan: qr, amountJmd: 5000, method: "cash", deviceId: device() });
  assert.equal(!t.ok && t.result, "credits_expired");
  const s = await recordSale({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, items: [{ menuItemId: fx.dragon.id, qty: 1 }], method: "credits", scan: qr, deviceId: device() });
  assert.equal(!s.ok && s.result, "credits_expired");
  assert.equal(await getBalance(account.id), 0);
});

test("refunds and adjustments after expiry don't leave an orphaned balance", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  const sale = await recordSale({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, items: [{ menuItemId: fx.hummus.id, qty: 1 }], method: "credits", scan: qr, deviceId: device() });
  assert.ok(sale.ok);
  await setExpiryTime("00:00");
  await runCreditExpiry();
  assert.equal(await getBalance(account.id), 0);
  await refundOrder({ staff: fx.admin, orderId: sale.ok ? sale.orderId : "", reason: "cold food" });
  assert.equal(await getBalance(account.id), 0, "refunded credits are forfeited straight away");
  await assert.rejects(adjustCredits({ staff: fx.admin, accountId: account.id, amountJmd: 10000, reason: "goodwill" }), /expired/);
});

test("credits that reach an already-expired account are picked up by the next run", async () => {
  const { account } = await makeBooking(fx, { passType: "DAY", checkIn: true });
  await setExpiryTime("00:00");
  await runCreditExpiry();
  // Simulate credits arriving after the expiry entry (e.g. written by an older code path).
  await prisma.$transaction((tx) => appendLedger(tx, { accountId: account.id, type: "adjustment", amount: 500, note: "late" }));
  const r = await runCreditExpiry();
  assert.equal(r.expiredCredits >= 500, true);
  assert.equal(await getBalance(account.id), 0);
  assert.equal(await prisma.ledgerEntry.count({ where: { accountId: account.id, type: "expiry" } }), 2);
  assert.deepEqual((await runCreditExpiry()).expiredCredits, 0, "still idempotent");
});
