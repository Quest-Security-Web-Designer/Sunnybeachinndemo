import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { getBalance } from "../src/lib/ledger";
import { adjustCredits, recordSale, refundOrder, topUp } from "../src/lib/sales";
import { creditFlow, dailyCredits } from "../src/lib/reports";
import { device, makeBooking, prisma, resetDb, seedFixture, setExpiryTime, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
beforeEach(() => setExpiryTime("23:59"));
after(() => prisma.$disconnect());

const sale = (scan: string, items: { menuItemId: string; qty: number }[], staff = fx.marhabaStaff) =>
  recordSale({ staff, outletId: fx.marhaba.id, items, method: "credits", scan, deviceId: device() });

test("ledger is append-only: UPDATE and DELETE are rejected by the database", async () => {
  const { account } = await makeBooking(fx, { passType: "DAY" });
  const entry = await prisma.ledgerEntry.findFirstOrThrow({ where: { accountId: account.id } });
  await assert.rejects(prisma.ledgerEntry.update({ where: { id: entry.id }, data: { amount: 999999 } }), /append-only/);
  await assert.rejects(prisma.ledgerEntry.delete({ where: { id: entry.id } }), /append-only/);
  await assert.rejects(prisma.$executeRawUnsafe(`UPDATE "LedgerEntry" SET amount = 1 WHERE id = '${entry.id}'`), /append-only/);
  await assert.rejects(prisma.$executeRawUnsafe(`DELETE FROM "LedgerEntry" WHERE "accountId" = '${account.id}'`), /append-only/);
  await assert.rejects(prisma.ledgerEntry.updateMany({ data: { note: "x" } }), /append-only/);
  const still = await prisma.ledgerEntry.findUniqueOrThrow({ where: { id: entry.id } });
  assert.equal(still.amount, 12000);
});

test("ledger CHECK constraint: a charge can't be positive, a purchase can't be negative", async () => {
  const { account } = await makeBooking(fx, { passType: "DAY" });
  await assert.rejects(prisma.ledgerEntry.create({ data: { accountId: account.id, type: "charge", amount: 500 } }));
  await assert.rejects(prisma.ledgerEntry.create({ data: { accountId: account.id, type: "purchase", amount: -500 } }));
  assert.equal(await getBalance(account.id), 12000);
});

test("credits sale before gate check-in is rejected", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "FAMILY" });
  const r = await sale(qr, [{ menuItemId: fx.hummus.id, qty: 1 }]);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.result, "not_checked_in");
  assert.equal(await getBalance(account.id), 9000);
  assert.equal(await prisma.order.count({ where: { accountId: account.id } }), 0);
});

test("credits sale with too little balance is rejected (Beach Entry has 0 credits; big orders too)", async () => {
  const beach = await makeBooking(fx, { passType: "BEACH", adults: 1, checkIn: true });
  const r1 = await sale(beach.qr, [{ menuItemId: fx.dragon.id, qty: 1 }]);
  assert.equal(!r1.ok && r1.result, "insufficient_funds");
  const fam = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  const r2 = await sale(fam.qr, [{ menuItemId: fx.hummus.id, qty: 5 }]); // 10,400 > 9,000
  assert.equal(!r2.ok && r2.result, "insufficient_funds");
  assert.equal(await getBalance(fam.account.id), 9000);
});

test("Hummus + Dragon on credits reduces the derived balance by the server-side price", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  const r = await sale(qr, [
    { menuItemId: fx.hummus.id, qty: 1 },
    { menuItemId: fx.dragon.id, qty: 1 },
  ]);
  assert.ok(r.ok, !r.ok ? r.message : "");
  assert.equal(r.ok && r.totalJmd, 3280);
  assert.equal(r.ok && r.balanceAfter, 9000 - 3280);
  assert.equal(await getBalance(account.id), 5720);
  const entries = await prisma.ledgerEntry.findMany({ where: { accountId: account.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(entries.map((e) => [e.type, e.amount]), [["purchase", 9000], ["charge", -3280]]);
  assert.equal(await prisma.activityLog.count({ where: { action: "charge", accountId: account.id, staffId: fx.marhabaStaff.id, outletId: fx.marhaba.id } }), 1);
});

test("outlet scope: staff of another outlet can't charge here; items from another outlet are refused", async () => {
  const { qr } = await makeBooking(fx, { passType: "DAY", checkIn: true });
  await assert.rejects(sale(qr, [{ menuItemId: fx.hummus.id, qty: 1 }], fx.clubStaff), /can't sell/);
  await assert.rejects(
    recordSale({ staff: fx.clubStaff, outletId: fx.clubBar.id, items: [{ menuItemId: fx.hummus.id, qty: 1 }], method: "credits", scan: qr }),
    /not on this outlet's menu/,
  );
});

test("concurrent double charge cannot overdraw (10 parallel charges of 4,160 on 12,000)", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "DAY", checkIn: true });
  const results = await Promise.all(Array.from({ length: 10 }, () => sale(qr, [{ menuItemId: fx.hummus.id, qty: 2 }])));
  const ok = results.filter((r) => r.ok).length;
  assert.equal(ok, 2);
  assert.ok(results.filter((r) => !r.ok).every((r) => !r.ok && r.result === "insufficient_funds"));
  assert.equal(await getBalance(account.id), 12000 - 2 * 4160);
});

test("concurrent charges through the QR and a linked wristband share one balance", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "DAY", checkIn: true });
  const { linkWristband } = await import("../src/lib/gate");
  const { makeWristbands } = await import("./helpers");
  const [band] = await makeWristbands(1);
  const l = await linkWristband({ accountId: account.id, rawBand: band.code, staff: fx.gate });
  assert.ok(l.ok);
  const scans = Array.from({ length: 8 }, (_, i) => (i % 2 ? qr : band.code));
  const results = await Promise.all(scans.map((s) => sale(s, [{ menuItemId: fx.hummus.id, qty: 2 }])));
  assert.equal(results.filter((r) => r.ok).length, 2);
  assert.ok((await getBalance(account.id)) >= 0);
});

test("credits after the expiry time are rejected (sale and top-up)", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  await setExpiryTime("00:00"); // expiry already passed today
  const r = await sale(qr, [{ menuItemId: fx.dragon.id, qty: 1 }]);
  assert.equal(!r.ok && r.result, "credits_expired");
  const t = await topUp({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, scan: qr, amountJmd: 1000, method: "card", deviceId: device() });
  assert.equal(!t.ok && t.result, "credits_expired");
  // Card / Lynk / cash sales still work after 5 PM.
  const cash = await recordSale({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, items: [{ menuItemId: fx.dragon.id, qty: 1 }], method: "lynk" });
  assert.ok(cash.ok);
  assert.equal(await getBalance(account.id), 9000);
});

test("top-up adds credits immediately and records method + provider", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "BEACH", adults: 1, checkIn: true });
  const t = await topUp({ staff: fx.clubStaff, outletId: fx.clubBar.id, scan: qr, amountJmd: 5000, method: "lynk", deviceId: device() });
  assert.ok(t.ok && t.balanceAfter === 5000);
  const p = await prisma.payment.findFirstOrThrow({ where: { accountId: account.id, kind: "top_up" } });
  assert.deepEqual([p.method, p.provider, p.status, p.outletId], ["lynk", "lynk_qr", "succeeded", fx.clubBar.id]);
  for (const bad of [0, -5, 1.5, 300000]) {
    const r = await topUp({ staff: fx.clubStaff, outletId: fx.clubBar.id, scan: qr, amountJmd: bad, method: "cash", deviceId: device() });
    assert.equal(r.ok, false, `amount ${bad}`);
  }
  assert.equal(await getBalance(account.id), 5000);
});

test("refund of a credits order adds an adjustment; the original charge is untouched; second refund refused", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  const r = await sale(qr, [{ menuItemId: fx.hummus.id, qty: 1 }]);
  assert.ok(r.ok);
  await refundOrder({ staff: fx.admin, orderId: r.ok ? r.orderId : "", reason: "wrong table" });
  assert.equal(await getBalance(account.id), 9000);
  await assert.rejects(refundOrder({ staff: fx.admin, orderId: r.ok ? r.orderId : "", reason: "again" }), /Already refunded/);
  await assert.rejects(adjustCredits({ staff: fx.admin, accountId: account.id, amountJmd: -9001, reason: "too much" }), /below zero/);
  await assert.rejects(adjustCredits({ staff: fx.marhabaStaff, accountId: account.id, amountJmd: 10, reason: "nope" }), /Only admins/);
});

test("'credits spent' leaves out refunded credit orders, so it reconciles with outlet credit sales", async () => {
  const { qr } = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  const before = await creditFlow({ full: true, outletId: null }, fx.today);
  const r = await sale(qr, [{ menuItemId: fx.hummus.id, qty: 1 }]);
  assert.ok(r.ok);
  const mid = await creditFlow({ full: true, outletId: null }, fx.today);
  assert.equal(mid.spent - before.spent, 2080);
  await refundOrder({ staff: fx.admin, orderId: r.ok ? r.orderId : "", reason: "wrong order" });
  const after = await creditFlow({ full: true, outletId: null }, fx.today);
  assert.equal(after.spent, before.spent, "refunded charge not counted as spent");
  assert.equal(after.adjustments, before.adjustments, "refund adjustment not counted as an adjustment");
  const day = (await dailyCredits({ full: true, outletId: null }, fx.today, fx.today))[0];
  assert.equal(day.spent, after.spent);
});
