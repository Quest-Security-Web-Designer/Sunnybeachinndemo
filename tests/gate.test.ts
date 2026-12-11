import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { buildGateManifest, checkInAccount, deactivateWristband, linkWristband } from "../src/lib/gate";
import { resolveScan } from "../src/lib/scan";
import { SCAN_LIMIT } from "../src/lib/ratelimit";
import { recordSale } from "../src/lib/sales";
import { getBalance } from "../src/lib/ledger";
import { formatJmDate } from "../src/lib/time";
import { qrPayload, sha256Hex } from "../src/lib/tokens";
import { device, makeBooking, makeWristbands, prisma, resetDb, seedFixture, tomorrow, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
after(() => prisma.$disconnect());

test("concurrent check-ins of the same account (two tablets + offline replays): exactly one wins", async () => {
  const { account } = await makeBooking(fx, { passType: "FAMILY" });
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, i) => checkInAccount({ accountId: account.id, staff: fx.gate, deviceId: `tablet-${i % 2}`, offline: i > 3, clientEventId: `evt-${i}` })),
  );
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.ok(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === "already_checked_in"));
  assert.equal(await prisma.activityLog.count({ where: { action: "check_in", accountId: account.id } }), 1);
  assert.equal((await prisma.account.findUniqueOrThrow({ where: { id: account.id } })).status, "checked_in");
});

test("the same offline event synced twice (same clientEventId) is recognised as a duplicate", async () => {
  const { account } = await makeBooking(fx, { passType: "DAY" });
  const at = new Date(Date.now() - 60_000);
  const first = await checkInAccount({ accountId: account.id, staff: fx.gate, offline: true, at, clientEventId: "offline-abc" });
  assert.ok(first.ok);
  const again = await Promise.all([1, 2, 3].map(() => checkInAccount({ accountId: account.id, staff: fx.gate, offline: true, at, clientEventId: "offline-abc" })));
  assert.ok(again.every((r) => !r.ok && r.reason === "duplicate_event"));
  assert.equal(await prisma.activityLog.count({ where: { action: "check_in", accountId: account.id } }), 1);
  const acct = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
  assert.equal(acct.checkedInAt?.getTime(), at.getTime(), "offline check-in keeps the tablet's timestamp");
});

test("check-in only on the visit date; scanning early says 'not valid until <date>'", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "DAY", date: tomorrow() });
  const r = await checkInAccount({ accountId: account.id, staff: fx.gate });
  assert.equal(!r.ok && r.reason, "wrong_date");
  const s = await resolveScan(qr, { action: "gate_lookup", staffId: fx.gate.id, deviceId: device() });
  assert.equal(!s.ok && s.result, "not_yet_valid");
  assert.equal(!s.ok && s.message, `This QR code is not valid until ${formatJmDate(tomorrow())}.`);
  const pub = await resolveScan(qr, { action: "public_view", ip: "203.0.113.9" });
  assert.equal(!pub.ok && pub.result, "not_yet_valid");
});

test("cancelled bookings can't be checked in; forged codes are logged as invalid", async () => {
  const { account, booking, qr } = await makeBooking(fx, { passType: "DAY" });
  await prisma.booking.update({ where: { id: booking.id }, data: { status: "cancelled" } });
  assert.equal((await checkInAccount({ accountId: account.id, staff: fx.gate }).then((r) => !r.ok && r.reason)), "not_confirmed");
  const forged = qr.slice(0, -2) + (qr.endsWith("AA") ? "BB" : "AA");
  const dev = device();
  const s = await resolveScan(forged, { action: "gate_lookup", staffId: fx.gate.id, deviceId: dev, location: "gate" });
  assert.equal(!s.ok && s.result, "bad_signature");
  const log = await prisma.scanLog.findFirstOrThrow({ where: { deviceId: dev } });
  assert.deepEqual([log.result, log.staffId, log.location, log.accountId], ["bad_signature", fx.gate.id, "gate", null]);
});

test("scans are rate-limited per staff user; rotating the device id doesn't reset the limit", async () => {
  const u = await prisma.user.create({ data: { email: "ratelimit@test", name: "rl", passwordHash: "x", role: "gate_staff" } });
  const outcomes = [];
  for (let i = 0; i < SCAN_LIMIT.limit + 2; i++) outcomes.push((await resolveScan("junk", { action: "gate_lookup", staffId: u.id, deviceId: device() })).result);
  assert.equal(outcomes.filter((r) => r === "rate_limited").length, 2);
});

test("wristbands: link limit = headcount, a deactivated band is rejected everywhere", async () => {
  const { account, qr } = await makeBooking(fx, { passType: "FAMILY", headcount: 2 });
  const [b1, b2, b3, b4] = await makeWristbands(4);
  const notYet = await linkWristband({ accountId: account.id, rawBand: b1.code, staff: fx.gate });
  assert.ok(!notYet.ok && /Check the guest in/.test(notYet.error));
  await checkInAccount({ accountId: account.id, staff: fx.gate });

  assert.ok((await linkWristband({ accountId: account.id, rawBand: b1.code, staff: fx.gate })).ok);
  const dup = await linkWristband({ accountId: account.id, rawBand: b1.code, staff: fx.gate });
  assert.ok(!dup.ok && /already linked/.test(dup.error));
  assert.ok((await linkWristband({ accountId: account.id, rawBand: b2.code, staff: fx.gate })).ok);
  const third = await linkWristband({ accountId: account.id, rawBand: b3.code, staff: fx.gate });
  assert.ok(!third.ok && /for 2 people/.test(third.error), "3rd band on a 2-person booking is refused");

  // Forged wristband code is refused.
  const forged = b4.code.slice(0, -1) + (b4.code.endsWith("A") ? "B" : "A");
  assert.equal((await linkWristband({ accountId: account.id, rawBand: forged, staff: fx.gate })).ok, false);

  // The band spends from the shared balance.
  const sale = await recordSale({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, items: [{ menuItemId: fx.dragon.id, qty: 1 }], method: "credits", scan: b1.code, deviceId: device() });
  assert.ok(sale.ok);
  assert.equal(await getBalance(account.id), 9000 - 1200);

  // Lost band: deactivate -> rejected at POS, and a replacement can be linked.
  const d = await deactivateWristband({ wristbandId: b1.id, staff: fx.gate });
  assert.ok(d.ok);
  assert.equal((await deactivateWristband({ wristbandId: b1.id, staff: fx.gate })).ok, false);
  const lost = await recordSale({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, items: [{ menuItemId: fx.dragon.id, qty: 1 }], method: "credits", scan: b1.code, deviceId: device() });
  assert.equal(!lost.ok && lost.result, "deactivated");
  const relink = await linkWristband({ accountId: account.id, rawBand: b1.code, staff: fx.gate });
  assert.ok(!relink.ok && /deactivated/.test(relink.error));
  assert.ok((await linkWristband({ accountId: account.id, rawBand: b3.code, staff: fx.gate })).ok, "replacement band fits after deactivation");
  assert.equal(await getBalance(account.id), 7800);

  // The QR still works.
  assert.ok((await recordSale({ staff: fx.marhabaStaff, outletId: fx.marhaba.id, items: [{ menuItemId: fx.dragon.id, qty: 1 }], method: "credits", scan: qr, deviceId: device() })).ok);
});

test("concurrent links of more bands than people never exceed the headcount", async () => {
  const { account } = await makeBooking(fx, { passType: "FAMILY", headcount: 3, checkIn: true });
  const bands = await makeWristbands(6);
  const results = await Promise.all(bands.map((b) => linkWristband({ accountId: account.id, rawBand: b.code, staff: fx.gate })));
  assert.equal(results.filter((r) => r.ok).length, 3);
  assert.equal(await prisma.wristband.count({ where: { accountId: account.id, active: true } }), 3);
});

test("an unlinked wristband doesn't spend", async () => {
  const [band] = await makeWristbands(1);
  const r = await resolveScan(band.code, { action: "charge", staffId: fx.marhabaStaff.id, deviceId: device() });
  assert.equal(!r.ok && r.result, "unlinked");
});

test("offline gate manifest: Ed25519-signed, holds only hashes (no raw tokens)", async () => {
  const { account } = await makeBooking(fx, { passType: "DAY" });
  const { manifest, body, signature, publicKey } = await buildGateManifest();
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
  assert.ok(verify(null, Buffer.from(body), key, Buffer.from(signature, "base64url")));
  assert.equal(verify(null, Buffer.from(body.replace('"pending"', '"checked_in"')), key, Buffer.from(signature, "base64url")), false);
  assert.equal(manifest.date, fx.today);
  const entry = manifest.entries.find((e) => e.accountId === account.id);
  assert.ok(entry && entry.k === sha256Hex(qrPayload(account.token)) && entry.status === "pending");
  assert.notEqual(entry.k, account.tokenHash, "keyed on the signed payload, not the bare token");
  assert.ok(!body.includes(account.token), "the raw token never leaves the server");
  const tomorrowBooking = await makeBooking(fx, { passType: "DAY", date: tomorrow() });
  const m2 = await buildGateManifest();
  assert.ok(!m2.manifest.entries.some((e) => e.accountId === tomorrowBooking.account.id), "only today's bookings");
});

test("a cancelled FUTURE booking reads as cancelled, not 'not valid until <date>'", async () => {
  const { booking, qr } = await makeBooking(fx, { passType: "DAY", date: tomorrow() });
  await prisma.booking.update({ where: { id: booking.id }, data: { status: "cancelled" } });
  const pub = await resolveScan(qr, { action: "public_view", ip: "203.0.113.9" });
  assert.equal(!pub.ok && pub.result, "cancelled");
});
