import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { applyPaymentResult, BookingInputError, isExpiredUnpaid, startCheckout, type CheckoutInput } from "../src/lib/bookings";
import { getProvider } from "../src/lib/payments/registry";
import { lynkSimAct } from "../src/lib/payments/lynk-sim";
import { PAYMENT_GRACE_MINUTES } from "../src/lib/payments/sim-common";
import { WIPAY_TEST_CARDS, wipaySim, wipaySimSubmit } from "../src/lib/payments/wipay-sim";
import { POST as lynkSimAction } from "../src/app/api/payments/lynk/sim-action/route";
import { POST as wipaySimSubmitRoute } from "../src/app/api/payments/wipay/sim-submit/route";
import { addDays } from "../src/lib/time";
import { prisma, resetDb, seedFixture, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
after(() => prisma.$disconnect());

let n = 0;
const tourist = (provider: "wipay" | "lynk", extra: Partial<CheckoutInput> = {}): CheckoutInput => ({
  passType: "FAMILY",
  headcount: 3,
  visitDate: addDays(fx.today, 5),
  name: "Pat Late",
  email: `late${++n}@example.com`,
  phone: `876 555 ${String(1000 + n).slice(-4)}`,
  provider,
  ...extra,
});
const simRefOf = (redirectUrl: string) => redirectUrl.split("/").pop()!;
const card = (number: string) => ({ number, expiry: "12/29", cvv: "123", name: "Pat Late" });
const pastDeadline = () => new Date(Date.now() - (PAYMENT_GRACE_MINUTES + 5) * 60_000);

async function withDemoMode<T>(on: boolean, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.DEMO_MODE;
  process.env.DEMO_MODE = on ? "true" : "false";
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = prev;
  }
}

const jsonReq = (url: string, body: unknown) =>
  new Request(`http://localhost:3000${url}`, { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "10.9.9.9" }, body: JSON.stringify(body) });

test("DEMO_MODE=false: the simulator routes are 404 and checkout refuses simulated providers", async () => {
  const c = await startCheckout(tourist("lynk"));
  const b = await prisma.booking.findUniqueOrThrow({ where: { ref: c.bookingRef } });
  await withDemoMode(false, async () => {
    const r1 = await lynkSimAction(jsonReq("/api/payments/lynk/sim-action", { ref: simRefOf(c.redirectUrl), k: b.viewKey, action: "approve" }));
    assert.equal(r1.status, 404);
    const r2 = await wipaySimSubmitRoute(jsonReq("/api/payments/wipay/sim-submit", { ref: "WP0000000000000000", k: b.viewKey, number: WIPAY_TEST_CARDS.approve, expiry: "12/29", cvv: "123", name: "X" }));
    assert.equal(r2.status, 404);
    assert.equal(getProvider("wipay"), null);
    assert.equal(getProvider("lynk"), null);
    await assert.rejects(startCheckout(tourist("wipay")), (e: unknown) => e instanceof BookingInputError && /not configured/.test(e.message));
    // Even the library calls refuse, and signed sim webhooks are ignored.
    const act = await lynkSimAct(simRefOf(c.redirectUrl), "approve");
    assert.equal(act.ok, false);
  });
  assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status, "pending_payment");
  assert.equal((await prisma.simTransaction.findUniqueOrThrow({ where: { ref: simRefOf(c.redirectUrl) } })).status, "pending");
});

test("DEMO_MODE=true: the WiPay test card still approves end to end", async () => {
  const c = await startCheckout(tourist("wipay"));
  const b = await prisma.booking.findUniqueOrThrow({ where: { ref: c.bookingRef } });
  const res = await wipaySimSubmitRoute(jsonReq("/api/payments/wipay/sim-submit", { ref: simRefOf(c.redirectUrl), k: b.viewKey, ...card(WIPAY_TEST_CARDS.approve) }));
  assert.equal(res.status, 200);
  const { callbackUrl } = (await res.json()) as { callbackUrl: string };
  const hook = await wipaySim.handleWebhook(new Request(`http://localhost:3000${callbackUrl}`));
  assert.equal(hook?.status, "succeeded");
  const out = await applyPaymentResult(hook!.paymentId, hook!.status);
  assert.equal(out?.bookingStatus, "confirmed");
});

test("past the payment deadline the simulators refuse: 'This payment link has expired'; never confirmed", async () => {
  const c = await startCheckout(tourist("lynk"));
  const b = await prisma.booking.update({ where: { ref: c.bookingRef }, data: { holdExpiresAt: pastDeadline() } });
  assert.ok(isExpiredUnpaid(b, 15));
  const act = await lynkSimAct(simRefOf(c.redirectUrl), "approve");
  assert.equal(act.ok, false);
  assert.match(!act.ok ? act.error : "", /expired/);
  const res = await lynkSimAction(jsonReq("/api/payments/lynk/sim-action", { ref: simRefOf(c.redirectUrl), k: b.viewKey, action: "approve" }));
  assert.equal(res.status, 409);
  assert.notEqual((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status, "confirmed");

  const w = await startCheckout(tourist("wipay"));
  await prisma.booking.update({ where: { ref: w.bookingRef }, data: { holdExpiresAt: pastDeadline() } });
  const sub = await wipaySimSubmit(simRefOf(w.redirectUrl), card(WIPAY_TEST_CARDS.approve));
  assert.equal(sub.ok, false);
});

test("a price change between hold and a late payment: the booking is NOT confirmed at the old price (refunded + cancelled)", async () => {
  const c = await startCheckout(tourist("lynk"));
  const b = await prisma.booking.findUniqueOrThrow({ where: { ref: c.bookingRef } });
  assert.equal(b.amountJmd, 9000);
  // The provider approved (e.g. the money arrived days later), then the price went up and the deadline passed.
  await prisma.simTransaction.update({ where: { ref: simRefOf(c.redirectUrl) }, data: { status: "approved" } });
  await prisma.settings.update({ where: { id: 1 }, data: { familyPassPriceJmd: 10000 } });
  await prisma.booking.update({ where: { id: b.id }, data: { holdExpiresAt: pastDeadline() } });
  try {
    const payment = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } });
    const out = await applyPaymentResult(payment.id, "succeeded");
    assert.equal(out?.bookingStatus, "cancelled");
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: { account: true, payments: true } });
    assert.equal(after.account, null);
    assert.equal(after.payments[0].status, "refunded");
    assert.equal((await prisma.simTransaction.findUniqueOrThrow({ where: { ref: simRefOf(c.redirectUrl) } })).status, "refunded");
  } finally {
    await prisma.settings.update({ where: { id: 1 }, data: { familyPassPriceJmd: 9000 } });
  }
});

test("a late payment past the deadline at an unchanged price, with capacity free, is still honoured", async () => {
  const c = await startCheckout(tourist("lynk"));
  const b = await prisma.booking.findUniqueOrThrow({ where: { ref: c.bookingRef } });
  await prisma.simTransaction.update({ where: { ref: simRefOf(c.redirectUrl) }, data: { status: "approved" } });
  await prisma.booking.update({ where: { id: b.id }, data: { holdExpiresAt: pastDeadline() } });
  const payment = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } });
  const out = await applyPaymentResult(payment.id, "succeeded");
  assert.equal(out?.bookingStatus, "confirmed");
});
