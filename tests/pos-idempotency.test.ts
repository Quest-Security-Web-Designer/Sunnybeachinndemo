import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getBalance } from "../src/lib/ledger";
import { recordSale, topUp } from "../src/lib/sales";
import { device, makeBooking, prisma, resetDb, seedFixture, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
after(() => prisma.$disconnect());

test("a credits sale retried with the same clientRequestId charges once and returns the original receipt", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  const id = randomUUID();
  const send = () =>
    recordSale({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, items: [{ menuItemId: fx.hummus.id, qty: 1 }], method: "credits", scan: qr, deviceId: device(), clientRequestId: id });
  const first = await send();
  // The till lost the response and re-sent the same request (also two copies racing).
  const [second, third] = await Promise.all([send(), send()]);
  assert.ok(first.ok && second.ok && third.ok);
  assert.equal(second.orderId, first.orderId);
  assert.equal(third.orderId, first.orderId);
  assert.equal(second.replayed, true);
  assert.equal(second.balanceAfter, 9000 - 2080);
  assert.deepEqual(second.lines, [{ name: "Hummus", qty: 1, unitPriceJmd: 2080 }]);
  assert.equal(await getBalance(account.id), 9000 - 2080);
  assert.equal(await prisma.order.count({ where: { clientRequestId: id } }), 1);
  assert.equal(await prisma.ledgerEntry.count({ where: { accountId: account.id, type: "charge" } }), 1);
});

test("concurrent first attempts with the same id still charge exactly once", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "DAY", checkIn: true });
  const id = randomUUID();
  const rs = await Promise.all(
    Array.from({ length: 5 }, () =>
      recordSale({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, items: [{ menuItemId: fx.dragon.id, qty: 2 }], method: "credits", scan: qr, deviceId: device(), clientRequestId: id }),
    ),
  );
  assert.ok(rs.every((r) => r.ok));
  assert.equal(new Set(rs.map((r) => r.ok && r.orderId)).size, 1);
  assert.equal(await getBalance(account.id), 12000 - 2400);
  assert.equal(await prisma.ledgerEntry.count({ where: { accountId: account.id, type: "charge" } }), 1);
});

test("card / cash sales with the same id are recorded once; a new id is a new sale", async () => {
  const id = randomUUID();
  // Items must be on the outlet's menu: add one to Club Inn Bar.
  const rum = await prisma.menuItem.create({ data: { outletId: fx.clubBar.id, name: "Rum Punch", category: "Cocktails", priceJmd: 1500 } });
  const sell = (crid: string) => recordSale({ staff: fx.clubStaff, outletId: fx.clubBar.id, items: [{ menuItemId: rum.id, qty: 1 }], method: "card", providerRef: "004521", clientRequestId: crid });
  const a = await sell(id);
  const b = await sell(id);
  assert.ok(a.ok && b.ok);
  assert.equal(a.orderId, b.orderId);
  assert.equal(b.ref, "004521");
  assert.equal(await prisma.order.count({ where: { clientRequestId: id } }), 1);
  assert.equal(await prisma.payment.count({ where: { orderId: a.orderId } }), 1);
  const c = await sell(randomUUID());
  assert.ok(c.ok && c.orderId !== a.orderId);
});

test("another staff member can't replay someone else's sale id", async () => {
  const rum = await prisma.menuItem.findFirstOrThrow({ where: { name: "Rum Punch" } });
  const id = randomUUID();
  await recordSale({ staff: fx.clubStaff, outletId: fx.clubBar.id, items: [{ menuItemId: rum.id, qty: 1 }], method: "cash", clientRequestId: id });
  await assert.rejects(recordSale({ staff: fx.admin, outletId: fx.clubBar.id, items: [{ menuItemId: rum.id, qty: 1 }], method: "cash", clientRequestId: id }), /another staff member/);
});

test("a top-up retried with the same clientRequestId credits once and returns the original receipt", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "FAMILY", checkIn: true });
  const id = randomUUID();
  const send = () => topUp({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, scan: qr, amountJmd: 5000, method: "card", providerRef: "AUTH1", deviceId: device(), clientRequestId: id });
  const first = await send();
  const [second, third] = await Promise.all([send(), send()]);
  assert.ok(first.ok && second.ok && third.ok);
  assert.equal(second.replayed, true);
  assert.equal(second.balanceAfter, 14000);
  assert.equal(second.amountJmd, 5000);
  assert.equal(second.ref, "AUTH1");
  assert.equal(await getBalance(account.id), 14000);
  assert.equal(await prisma.payment.count({ where: { clientRequestId: id } }), 1);
  assert.equal(await prisma.ledgerEntry.count({ where: { accountId: account.id, type: "top_up" } }), 1);
  // A fresh id is a fresh top-up.
  const again = await topUp({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, scan: qr, amountJmd: 1000, method: "cash", deviceId: device(), clientRequestId: randomUUID() });
  assert.ok(again.ok);
  assert.equal(await getBalance(account.id), 15000);
});
