/**
 * Round-1 logic fixes (batch logic-2): late credit-pass payments after the 5 PM expiry, the offline manifest's
 * adult/child split, the simulator approve/decline race, refund-due on cancel, backdated offline sync, and the
 * outlet-staff top-up ceiling.
 */
import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { applyPaymentResult, cancelBooking, refundDueJmd, startCheckout, type CheckoutInput } from "../src/lib/bookings";
import { buildGateManifest, checkInAccount, manifestIssuedStamp, OFFLINE_SKEW_MS, vetOfflineTime } from "../src/lib/gate";
import { lynkSimAct } from "../src/lib/payments/lynk-sim";
import { WIPAY_TEST_CARDS, wipaySimSubmit } from "../src/lib/payments/wipay-sim";
import { STAFF_TOP_UP_LIMIT, type SessionUser } from "../src/lib/roles";
import { topUp } from "../src/lib/sales";
import { addDays, jmInstant } from "../src/lib/time";
import { device, makeBooking, prisma, resetDb, seedFixture, setExpiryTime, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
after(() => prisma.$disconnect());

let n = 0;
const guest = (provider: "wipay" | "lynk", extra: Partial<CheckoutInput> = {}): CheckoutInput => ({
  passType: "FAMILY",
  headcount: 3,
  visitDate: addDays(fx.today, 3),
  name: "Tyrant Test",
  email: `l2-${++n}@example.com`,
  phone: `876 555 ${String(2000 + n).slice(-4)}`,
  provider,
  ...extra,
});
const simRefOf = (redirectUrl: string) => redirectUrl.split("/").pop()!;
const card = (number: string) => ({ number, expiry: "12/29", cvv: "123", name: "Tyrant Test" });

// ------------------------------------------------------------------------------------------------ L9

test("L9: a Family Pass for today paid after the 5 PM credit expiry is refunded and cancelled; Beach Entry still confirms", async () => {
  const fam = await startCheckout(guest("lynk", { visitDate: fx.today }));
  const beach = await startCheckout(guest("lynk", { visitDate: fx.today, passType: "BEACH", headcount: 2, adults: 2, children: 0 }));
  for (const c of [fam, beach]) await prisma.simTransaction.update({ where: { ref: simRefOf(c.redirectUrl) }, data: { status: "approved" } });
  const payOf = async (ref: string) => prisma.payment.findFirstOrThrow({ where: { booking: { ref } } });
  const [famPay, beachPay] = [await payOf(fam.bookingRef), await payOf(beach.bookingRef)];

  // The hold is still live at 17:05 (paid promptly), so only the credit expiry can stop the confirmation.
  await prisma.booking.updateMany({ where: { ref: { in: [fam.bookingRef, beach.bookingRef] } }, data: { holdExpiresAt: jmInstant(fx.today, "17:30") } });
  await setExpiryTime("17:00");
  mock.timers.enable({ apis: ["Date"], now: jmInstant(fx.today, "17:05").getTime() });
  try {
    const f = await applyPaymentResult(famPay.id, "succeeded");
    assert.equal(f?.bookingStatus, "cancelled", "credits would be dead on arrival: refund-and-cancel");
    const fb = await prisma.booking.findUniqueOrThrow({ where: { ref: fam.bookingRef }, include: { account: true, payments: true } });
    assert.equal(fb.account, null, "no account / credits loaded");
    assert.equal(fb.payments[0].status, "refunded");
    assert.match((fb.payments[0].meta as { reason?: string }).reason ?? "", /credits expired at 5:00 PM/);
    assert.match(fb.notes ?? "", /credit expiry/);

    const b = await applyPaymentResult(beachPay.id, "succeeded");
    assert.equal(b?.bookingStatus, "confirmed", "Beach Entry has no credits, so it still confirms after 5 PM");
  } finally {
    mock.timers.reset();
    await setExpiryTime("23:59");
  }
});

// ------------------------------------------------------------------------------------------------ L10

test("L10: the signed offline manifest carries the Beach Entry adult/child split", async () => {
  const { account } = await makeBooking(fx, { passType: "BEACH", headcount: 20, adults: 1, children: 19 });
  const { manifest, body, signature, publicKey } = await buildGateManifest();
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
  assert.ok(verify(null, Buffer.from(body), key, Buffer.from(signature, "base64url")), "signature still verifies");
  const e = manifest.entries.find((x) => x.accountId === account.id)!;
  assert.deepEqual({ passType: e.passType, headcount: e.headcount, adults: e.adults, children: e.children }, { passType: "BEACH", headcount: 20, adults: 1, children: 19 });
  // The split is inside the signed body: altering it breaks the signature.
  const forged = body.replace('"adults":1,"children":19', '"adults":20,"children":0');
  assert.notEqual(forged, body);
  assert.equal(verify(null, Buffer.from(forged), key, Buffer.from(signature, "base64url")), false);
});

// ------------------------------------------------------------------------------------------------ L11

test("L11: concurrent Lynk approve + decline: exactly one wins, the loser gets 'already complete'", async () => {
  for (let i = 0; i < 5; i++) {
    const c = await startCheckout(guest("lynk"));
    const ref = simRefOf(c.redirectUrl);
    const [a, d] = await Promise.all([lynkSimAct(ref, "approve"), lynkSimAct(ref, "decline")]);
    const wins = [a, d].filter((r) => r.ok);
    assert.equal(wins.length, 1, "exactly one action wins");
    const loser = [a, d].find((r) => !r.ok)!;
    assert.match(!loser.ok ? loser.error : "", /already complete/);
    const t = await prisma.simTransaction.findUniqueOrThrow({ where: { ref } });
    assert.equal(t.status, a.ok ? "approved" : "declined", "the sim record matches the winning response");
  }
});

test("L11: concurrent WiPay approve + decline submits: exactly one wins, the record matches it", async () => {
  for (let i = 0; i < 5; i++) {
    const c = await startCheckout(guest("wipay"));
    const ref = simRefOf(c.redirectUrl);
    const [a, d] = await Promise.all([wipaySimSubmit(ref, card(WIPAY_TEST_CARDS.approve)), wipaySimSubmit(ref, card(WIPAY_TEST_CARDS.decline))]);
    const wins = [a, d].filter((r) => r.ok);
    assert.equal(wins.length, 1, "exactly one submit wins");
    const loser = [a, d].find((r) => !r.ok)!;
    assert.match(!loser.ok ? loser.error : "", /already complete/);
    const t = await prisma.simTransaction.findUniqueOrThrow({ where: { ref } });
    assert.equal(t.status, a.ok ? "approved" : "declined");
  }
});

// ------------------------------------------------------------------------------------------------ L12

test("L12: cancelling a paid WiPay booking flags the refund (payment meta, activity, refundDueJmd)", async () => {
  const c = await startCheckout(guest("wipay"));
  const sub = await wipaySimSubmit(simRefOf(c.redirectUrl), card(WIPAY_TEST_CARDS.approve));
  assert.ok(sub.ok && sub.approved);
  const b = await prisma.booking.findUniqueOrThrow({ where: { ref: c.bookingRef }, include: { payments: true } });
  assert.equal((await applyPaymentResult(b.payments[0].id, "succeeded"))?.bookingStatus, "confirmed");

  await cancelBooking({ staff: fx.admin, bookingId: b.id, reason: "Guest asked to cancel" });
  const after = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: { payments: true } });
  assert.equal(after.status, "cancelled");
  assert.equal(after.payments[0].status, "succeeded", "money is still held until it is refunded");
  assert.equal(refundDueJmd(after.payments), b.amountJmd);
  assert.match(after.notes ?? "", /refund due J\$9,000/);
  const act = await prisma.activityLog.findFirstOrThrow({ where: { action: "booking_cancel", bookingId: b.id } });
  assert.equal(act.amountJmd, b.amountJmd);
  assert.match(String((act.details as { refundDue?: string }).refundDue), /REFUND DUE J\$9,000/);

  // A manual (offline-paid) booking has no online payment to refund.
  const { booking: manual } = await makeBooking(fx, { passType: "DAY", date: addDays(fx.today, 2) });
  await cancelBooking({ staff: fx.admin, bookingId: manual.id, reason: "No show" });
  const m = await prisma.booking.findUniqueOrThrow({ where: { id: manual.id }, include: { payments: true } });
  assert.equal(refundDueJmd(m.payments), 0);
});

// ------------------------------------------------------------------------------------------------ L13

test("L13: vetOfflineTime rejects backdating before the offline list (or >24h unverified) and flags late syncs", () => {
  const now = new Date("2026-12-11T20:00:00Z");
  const issuedAt = new Date(now.getTime() - 60 * 60_000).toISOString(); // list issued 1h ago
  const stamp = manifestIssuedStamp(issuedAt);
  // Normal: admitted during the outage, after the list was issued.
  const ok = vetOfflineTime(new Date(now.getTime() - 30 * 60_000), { manifestIssuedAt: issuedAt, manifestStamp: stamp, now });
  assert.equal(ok.backdated, false);
  assert.equal(ok.audit.lateSync, undefined);
  assert.equal(ok.at.toISOString(), new Date(now.getTime() - 30 * 60_000).toISOString());
  // Within clock skew before the list: fine.
  assert.equal(vetOfflineTime(new Date(Date.parse(issuedAt) - OFFLINE_SKEW_MS + 1000), { manifestIssuedAt: issuedAt, manifestStamp: stamp, now }).backdated, false);
  // 3h before the list: backdated, recorded at list time.
  const back = vetOfflineTime(new Date(Date.parse(issuedAt) - 3 * 3600_000), { manifestIssuedAt: issuedAt, manifestStamp: stamp, now });
  assert.equal(back.backdated, true);
  assert.equal(back.at.toISOString(), issuedAt);
  assert.match(String(back.audit.lateSync), /LATE SYNC: tablet time 180 min before its offline list/);
  // A forged stamp is not trusted: falls back to the 24h rule, and says the list was unverified.
  const forged = vetOfflineTime(new Date(Date.parse(issuedAt) - 3 * 3600_000), { manifestIssuedAt: new Date(0).toISOString(), manifestStamp: stamp, now });
  assert.equal(forged.audit.listUnverified, true);
  assert.equal(forged.backdated, false, "within 24h, so not clamped...");
  assert.match(String(forged.audit.lateSync), /received 240 min after/, "...but flagged as a late sync");
  assert.equal(vetOfflineTime(new Date(now.getTime() - 25 * 3600_000), { now }).backdated, true, ">24h without a verified list");
});

test("L13: a backdated offline check-in is stored at the list time with a LATE SYNC flag; a normal one keeps its time", async () => {
  const issuedAt = new Date(Date.now() - 2 * 60_000).toISOString();
  const stamp = manifestIssuedStamp(issuedAt);

  const { account: a1 } = await makeBooking(fx, { passType: "DAY" });
  const v1 = vetOfflineTime(new Date(Date.parse(issuedAt) - 3 * 3600_000), { manifestIssuedAt: issuedAt, manifestStamp: stamp });
  const r1 = await checkInAccount({ accountId: a1.id, staff: fx.gate, deviceId: device(), at: v1.at, offline: true, clientEventId: crypto.randomUUID(), audit: v1.audit });
  // (If the suite runs within 3h after midnight the claimed time is yesterday; the vetted time keeps it on today.)
  assert.ok(r1.ok);
  assert.equal(r1.checkedInAt.toISOString(), issuedAt, "not the backdated time");
  const act1 = await prisma.activityLog.findFirstOrThrow({ where: { action: "check_in", accountId: a1.id } });
  const d1 = act1.details as Record<string, unknown>;
  assert.match(String(d1.lateSync), /LATE SYNC/);
  assert.ok(d1.claimedAt && d1.receivedAt);

  const { account: a2 } = await makeBooking(fx, { passType: "DAY" });
  const at2 = new Date(Date.now() - 60_000);
  const v2 = vetOfflineTime(at2, { manifestIssuedAt: issuedAt, manifestStamp: stamp });
  const r2 = await checkInAccount({ accountId: a2.id, staff: fx.gate, deviceId: device(), at: v2.at, offline: true, clientEventId: crypto.randomUUID(), audit: v2.audit });
  assert.ok(r2.ok);
  assert.equal(r2.checkedInAt.toISOString(), at2.toISOString());
  const d2 = (await prisma.activityLog.findFirstOrThrow({ where: { action: "check_in", accountId: a2.id } })).details as Record<string, unknown>;
  assert.equal(d2.lateSync, undefined);
  assert.equal(d2.listIssuedAt, issuedAt);
});

// ------------------------------------------------------------------------------------------------ L14

test("L14: outlet staff top-ups above the ceiling need a manager; managers and admins can record them", async () => {
  const mgrRow = await prisma.user.create({ data: { email: "clubmgr@test", name: "Club Mgr", passwordHash: "x", role: "outlet_manager", outletId: fx.clubBar.id } });
  const mgr: SessionUser = { id: mgrRow.id, email: mgrRow.email, name: mgrRow.name, role: mgrRow.role, outletId: mgrRow.outletId };
  const { qr } = await makeBooking(fx, { passType: "DAY", checkIn: true });
  const at = (staff: SessionUser, amountJmd: number) => topUp({ staff, outletId: fx.clubBar.id, scan: qr, amountJmd, method: "cash", deviceId: device() });

  const big = await at(fx.clubStaff, 50_000);
  assert.equal(big.ok, false);
  assert.equal(!big.ok && big.result, "manager_needed");
  assert.match(!big.ok ? big.message : "", /need a manager/);
  assert.equal((await at(fx.clubStaff, STAFF_TOP_UP_LIMIT + 1)).ok, false);
  assert.ok((await at(fx.clubStaff, STAFF_TOP_UP_LIMIT)).ok, "the ceiling itself is allowed");
  assert.ok((await at(fx.clubStaff, 2_000)).ok);
  assert.ok((await at(mgr, 50_000)).ok, "an outlet manager can record it");
  assert.ok((await at(fx.admin, 50_000)).ok, "so can an admin");
  const staffTopUps = await prisma.activityLog.findMany({ where: { action: "top_up", staffId: fx.clubStaff.id } });
  assert.equal(staffTopUps.length, 2, "only the allowed top-ups were recorded");
});
