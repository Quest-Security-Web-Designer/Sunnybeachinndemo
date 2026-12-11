import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { applyPaymentResult, BookingInputError, cancelBooking, createManualBooking, startCheckout, type CheckoutInput } from "../src/lib/bookings";
import { getBalance } from "../src/lib/ledger";
import { getProvider } from "../src/lib/payments/registry";
import { lynkSim, lynkSimAct } from "../src/lib/payments/lynk-sim";
import { WIPAY_TEST_CARDS, wipaySim, wipaySimSubmit } from "../src/lib/payments/wipay-sim";
import { addDays } from "../src/lib/time";
import { prisma, resetDb, seedFixture, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
after(() => prisma.$disconnect());

const tourist = (provider: "wipay" | "lynk", extra: Partial<CheckoutInput> = {}): CheckoutInput => ({
  passType: "FAMILY",
  headcount: 3,
  visitDate: addDays(fx.today, 2),
  name: "Ann Tourist",
  email: "ann@example.com",
  phone: "+1 305 555 0100",
  provider,
  ...extra,
});

const card = (number: string) => ({ number, expiry: "12/29", cvv: "123", name: "Ann Tourist" });

async function stateOf(ref: string) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { ref }, include: { account: true, payments: true, emails: true } });
  const purchases = b.account ? await prisma.ledgerEntry.count({ where: { accountId: b.account.id, type: "purchase" } }) : 0;
  return { status: b.status, account: b.account, paymentStatus: b.payments[0]?.status, purchases, emails: b.emails.length };
}

const simRefOf = (redirectUrl: string) => redirectUrl.split("/").pop()!;

test("checkout rejects bad input server-side (5-person Family Pass, unknown provider, past date)", async () => {
  await assert.rejects(startCheckout(tourist("wipay", { headcount: 5 })), BookingInputError);
  await assert.rejects(startCheckout(tourist("paypal" as "wipay")), BookingInputError);
  await assert.rejects(startCheckout(tourist("wipay", { visitDate: addDays(fx.today, -1) })), BookingInputError);
  await assert.rejects(startCheckout(tourist("wipay", { email: "nope" })), BookingInputError);
  await prisma.settings.update({ where: { id: 1 }, data: { enabledProviders: ["lynk"] } });
  await assert.rejects(startCheckout(tourist("wipay")), BookingInputError, "disabled provider");
  await prisma.settings.update({ where: { id: 1 }, data: { enabledProviders: ["wipay", "lynk"] } });
});

test("WiPay: tampered callback hash/amount/status returns null and changes nothing", async () => {
  const { bookingRef, redirectUrl } = await startCheckout(tourist("wipay"));
  const ref = simRefOf(redirectUrl);
  const sub = await wipaySimSubmit(ref, card(WIPAY_TEST_CARDS.approve));
  assert.ok(sub.ok && sub.approved);
  const good = new URL(sub.ok ? sub.callbackUrl : "");

  const tampered: URL[] = [];
  const t1 = new URL(good); t1.searchParams.set("hash", "0".repeat(64)); tampered.push(t1);
  const t2 = new URL(good); t2.searchParams.set("total", "1"); tampered.push(t2);
  const t3 = new URL(good); t3.searchParams.delete("hash"); tampered.push(t3);
  const t4 = new URL(good); t4.searchParams.set("order_id", "someone-elses-payment"); tampered.push(t4);
  for (const u of tampered) assert.equal(await wipaySim.handleWebhook(new Request(u)), null, u.search);

  const s = await stateOf(bookingRef);
  assert.deepEqual([s.status, s.account, s.paymentStatus, s.emails], ["pending_payment", null, "pending", 0]);
});

test("WiPay: a declined card can't be turned into a success by editing the redirect", async () => {
  const { bookingRef, redirectUrl } = await startCheckout(tourist("wipay"));
  const ref = simRefOf(redirectUrl);
  const sub = await wipaySimSubmit(ref, card(WIPAY_TEST_CARDS.decline));
  assert.ok(sub.ok && !sub.approved);
  const forged = new URL(sub.ok ? sub.callbackUrl : "");
  forged.searchParams.set("status", "success"); // hash no longer matches
  assert.equal(await wipaySim.handleWebhook(new Request(forged)), null);
  // The genuine (signed) callback reports failure; applying it fails the booking and frees the hold.
  const genuine = await wipaySim.handleWebhook(new Request(sub.ok ? sub.callbackUrl : ""));
  assert.equal(genuine?.status, "failed");
  await applyPaymentResult(genuine!.paymentId, genuine!.status);
  const s = await stateOf(bookingRef);
  assert.deepEqual([s.status, s.account, s.paymentStatus], ["payment_failed", null, "failed"]);
  // Re-submitting on a finished transaction is refused.
  assert.equal((await wipaySimSubmit(ref, card(WIPAY_TEST_CARDS.approve))).ok, false);
});

test("WiPay approve: applyPaymentResult is idempotent (one account, one purchase entry, one email)", async () => {
  const { bookingRef, redirectUrl } = await startCheckout(tourist("wipay"));
  const sub = await wipaySimSubmit(simRefOf(redirectUrl), card(WIPAY_TEST_CARDS.approve));
  const res = await wipaySim.handleWebhook(new Request(sub.ok ? sub.callbackUrl : ""));
  assert.equal(res?.status, "succeeded");
  // Redirect callback, status poll and a retry all report the same result, some concurrently.
  const outcomes = await Promise.all([1, 2, 3, 4].map(() => applyPaymentResult(res!.paymentId, "succeeded")));
  outcomes.push(await applyPaymentResult(res!.paymentId, "succeeded"));
  assert.ok(outcomes.every((o) => o?.bookingStatus === "confirmed"));
  const s = await stateOf(bookingRef);
  assert.equal(s.status, "confirmed");
  assert.ok(s.account);
  assert.equal(await prisma.account.count({ where: { bookingId: s.account!.bookingId } }), 1);
  assert.equal(s.purchases, 1);
  assert.equal(s.emails, 1, "one confirmation email in the outbox");
  assert.equal(await getBalance(s.account!.id), 9000);
  // A late "failed" report can't undo a confirmed booking.
  await applyPaymentResult(res!.paymentId, "failed");
  assert.equal((await stateOf(bookingRef)).status, "confirmed");
  const email = await prisma.emailLog.findFirstOrThrow({ where: { booking: { ref: bookingRef } } });
  assert.equal(email.status, "logged");
  assert.match(email.subject, /Family Pass/);
  assert.match(email.html, /data:image\/png;base64,/);
  assert.match(email.html, /Card \(WiPay\)/);
  assert.match(email.html, /5:00 PM|11:59 PM/); // expiry rule (the test settings use 23:59)
});

test("Lynk: webhook with a bad signature is ignored; approve via signed webhook confirms", async () => {
  const { bookingRef, redirectUrl } = await startCheckout(tourist("lynk", { passType: "DAY", headcount: 1 }));
  const ref = simRefOf(redirectUrl);
  assert.equal((await lynkSimAct(ref, "request", "123")).ok, false, "needs a Jamaican number");
  assert.ok((await lynkSimAct(ref, "request", "876-555-0199")).ok);
  const act = await lynkSimAct(ref, "approve");
  assert.ok(act.ok && act.webhook);
  const { body, signature } = act.ok && act.webhook ? act.webhook : { body: "", signature: "" };
  const req = (sig: string | null, b = body) => new Request("http://localhost/api/payments/lynk/webhook", { method: "POST", body: b, headers: sig ? { "x-lynk-signature": sig } : {} });
  assert.equal(await lynkSim.handleWebhook(req(null)), null);
  assert.equal(await lynkSim.handleWebhook(req("f".repeat(64))), null);
  assert.equal(await lynkSim.handleWebhook(req(signature, body.replace("payment.approved", "payment.approved "))), null);
  assert.equal((await stateOf(bookingRef)).status, "pending_payment");
  const ok = await lynkSim.handleWebhook(req(signature));
  assert.equal(ok?.status, "succeeded");
  await applyPaymentResult(ok!.paymentId, ok!.status);
  await applyPaymentResult(ok!.paymentId, ok!.status);
  const s = await stateOf(bookingRef);
  assert.deepEqual([s.status, s.purchases, s.emails], ["confirmed", 1, 1]);
  assert.equal(await getProvider("lynk")!.getStatus(ref), "succeeded");
});

test("payment that lands after the hold lapsed and the date sold out is auto-refunded, not over-booked", async () => {
  await prisma.settings.update({ where: { id: 1 }, data: { dailyCapacity: 3 } });
  const date = addDays(fx.today, 7);
  const late = await startCheckout(tourist("wipay", { visitDate: date, headcount: 3 }));
  // Hold lapses, someone else books the date.
  await prisma.booking.update({ where: { ref: late.bookingRef }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
  const other = await startCheckout(tourist("wipay", { visitDate: date, headcount: 3, email: "other@example.com" }));
  const otherSub = await wipaySimSubmit(simRefOf(other.redirectUrl), card(WIPAY_TEST_CARDS.approve));
  const otherRes = await wipaySim.handleWebhook(new Request(otherSub.ok ? otherSub.callbackUrl : ""));
  await applyPaymentResult(otherRes!.paymentId, "succeeded");
  // Now the first patron's payment arrives.
  const sub = await wipaySimSubmit(simRefOf(late.redirectUrl), card(WIPAY_TEST_CARDS.approve));
  const res = await wipaySim.handleWebhook(new Request(sub.ok ? sub.callbackUrl : ""));
  const out = await applyPaymentResult(res!.paymentId, "succeeded");
  assert.equal(out?.bookingStatus, "cancelled");
  const s = await stateOf(late.bookingRef);
  assert.deepEqual([s.status, s.paymentStatus, s.account], ["cancelled", "refunded", null]);
  assert.equal(await wipaySim.getStatus(simRefOf(late.redirectUrl)), "refunded");
  await prisma.settings.update({ where: { id: 1 }, data: { dailyCapacity: 200 } });
});

/** Pay a pending WiPay checkout with the approve card and deliver the signed callback. */
async function payWipay(redirectUrl: string) {
  const sub = await wipaySimSubmit(simRefOf(redirectUrl), card(WIPAY_TEST_CARDS.approve));
  const res = await wipaySim.handleWebhook(new Request(sub.ok ? sub.callbackUrl : ""));
  return applyPaymentResult(res!.paymentId, "succeeded");
}

test("an admin-cancelled pending booking is NOT resurrected when the payment completes: it is refunded", async () => {
  const c = await startCheckout(tourist("wipay", { email: "cancelled@example.com", visitDate: addDays(fx.today, 3) }));
  const b = await prisma.booking.findUniqueOrThrow({ where: { ref: c.bookingRef } });
  await cancelBooking({ staff: fx.admin, bookingId: b.id, reason: "fraud suspected" });
  const out = await payWipay(c.redirectUrl);
  assert.equal(out?.bookingStatus, "cancelled");
  const s = await stateOf(c.bookingRef);
  assert.deepEqual([s.status, s.paymentStatus, s.account, s.purchases, s.emails], ["cancelled", "refunded", null, 0, 0]);
  assert.match((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).notes ?? "", /Cancelled: fraud suspected/);
  assert.equal(await wipaySim.getStatus(simRefOf(c.redirectUrl)), "refunded");
});

test("a payment completed after the visit date is refunded, not confirmed", async () => {
  const c = await startCheckout(tourist("wipay", { email: "late@example.com", visitDate: fx.today, passType: "BEACH", headcount: undefined, adults: 2 }));
  const yesterday = new Date(addDays(fx.today, -1) + "T00:00:00Z");
  await prisma.booking.update({ where: { ref: c.bookingRef }, data: { visitDate: yesterday } });
  const out = await payWipay(c.redirectUrl);
  assert.equal(out?.bookingStatus, "cancelled");
  const s = await stateOf(c.bookingRef);
  assert.deepEqual([s.status, s.paymentStatus, s.account], ["cancelled", "refunded", null]);
});

test("if the provider refuses the late refund, the payment is NOT marked refunded but flagged for a manual refund", async () => {
  const c = await startCheckout(tourist("wipay", { email: "refundfail@example.com", visitDate: addDays(fx.today, 4) }));
  const b = await prisma.booking.findUniqueOrThrow({ where: { ref: c.bookingRef } });
  await cancelBooking({ staff: fx.admin, bookingId: b.id, reason: "customer asked" });
  const realRefund = wipaySim.refund;
  (wipaySim as { refund: typeof realRefund }).refund = async () => ({ ok: false, message: "provider down" });
  try {
    await payWipay(c.redirectUrl);
  } finally {
    (wipaySim as { refund: typeof realRefund }).refund = realRefund;
  }
  const p = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } });
  assert.equal(p.status, "succeeded");
  assert.deepEqual((p.meta as { needsManualRefund?: boolean }).needsManualRefund, true);
  assert.equal((await stateOf(c.bookingRef)).status, "cancelled");
  assert.equal(await prisma.activityLog.count({ where: { bookingId: b.id, action: "refund_failed" } }), 1);
  // A repeated callback is a no-op (no double handling).
  await applyPaymentResult(p.id, "succeeded");
  assert.equal(await prisma.activityLog.count({ where: { bookingId: b.id, action: "refund_failed" } }), 1);
});

test("unpaid holds: one contact can't hold more than one booking's worth of people on a date", async () => {
  const date = addDays(fx.today, 9);
  await startCheckout(tourist("lynk", { email: "hoarder@example.com", visitDate: date, passType: "BEACH", headcount: undefined, adults: 20 }));
  await assert.rejects(
    startCheckout(tourist("lynk", { email: "hoarder@example.com", visitDate: date, passType: "BEACH", headcount: undefined, adults: 1 })),
    /awaiting payment/,
  );
  // Same phone, different email: still the same contact.
  await assert.rejects(
    startCheckout(tourist("lynk", { email: "hoarder2@example.com", visitDate: date, passType: "BEACH", headcount: undefined, adults: 1 })),
    /awaiting payment/,
  );
});

test("credit passes can't be bought for today after the credit expiry time (Beach Entry still can)", async () => {
  await prisma.settings.update({ where: { id: 1 }, data: { creditExpiryTime: "00:00" } });
  try {
    await assert.rejects(startCheckout(tourist("wipay", { email: "evening@example.com", visitDate: fx.today, passType: "DAY", headcount: 1 })), /expired/);
    await assert.rejects(
      createManualBooking({ staff: fx.admin, passType: "FAMILY", visitDate: fx.today, headcount: 2, name: "Eve Ning", email: "", phone: "", source: "comp" }),
      /expired/,
    );
    const ok = await startCheckout(tourist("wipay", { email: "evening2@example.com", phone: "876 555 0199", visitDate: fx.today, passType: "BEACH", headcount: undefined, adults: 1 }));
    assert.ok(ok.bookingRef);
  } finally {
    await prisma.settings.update({ where: { id: 1 }, data: { creditExpiryTime: "23:59" } });
  }
});

test("manual (guest-list) Beach Entry bookings may exceed the online 20-person limit", async () => {
  await assert.rejects(startCheckout(tourist("wipay", { email: "big@example.com", phone: "876 555 0300", passType: "BEACH", headcount: undefined, adults: 25 })), /at most 20/);
  const b = await createManualBooking({ staff: fx.admin, passType: "BEACH", visitDate: addDays(fx.today, 10), adults: 25, children: 5, name: "Big Group", email: "", phone: "", source: "comp" });
  assert.equal(b.headcount, 30);
  await assert.rejects(
    createManualBooking({ staff: fx.admin, passType: "BEACH", visitDate: addDays(fx.today, 10), adults: 51, name: "Too Big", email: "", phone: "", source: "comp" }),
    /At most 50/,
  );
});
