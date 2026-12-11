import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { acknowledgeDoubleAdmit, buildGateManifest, checkInAccount, openDoubleAdmitAlerts, recordOfflineDoubleAdmit } from "../src/lib/gate";
import { accountSummary } from "../src/lib/scan";
import { makeBooking, prisma, resetDb, seedFixture, type Fixture } from "./helpers";

let fx: Fixture;
before(async () => {
  await resetDb();
  fx = await seedFixture();
});
after(() => prisma.$disconnect());

test("partial admission: check in 2 of a 4-person Family Pass, admit up to 2 more, then every further admit is refused", async () => {
  const { account } = await makeBooking(fx, { passType: "FAMILY", headcount: 4 });
  const first = await checkInAccount({ accountId: account.id, staff: fx.gate, deviceId: "tab-a", count: 2 });
  assert.ok(first.ok);
  assert.deepEqual([first.admitted, first.admittedTotal, first.headcount], [2, 2, 4]);
  let s = await accountSummary(account.id);
  assert.equal(s.status, "checked_in");
  assert.equal(s.admittedCount, 2);

  // The "late family on screenshots": asking for 3 more is refused online.
  const tooMany = await checkInAccount({ accountId: account.id, staff: fx.gate, deviceId: "tab-a", count: 3 });
  assert.equal(!tooMany.ok && tooMany.reason, "too_many");

  const more = await checkInAccount({ accountId: account.id, staff: fx.gate, deviceId: "tab-a", count: 2 });
  assert.ok(more.ok);
  assert.equal(more.admittedTotal, 4);
  s = await accountSummary(account.id);
  assert.equal(s.admittedCount, 4);

  for (const count of [1, undefined]) {
    const r = await checkInAccount({ accountId: account.id, staff: fx.gate, deviceId: "tab-a", count });
    assert.equal(!r.ok && r.reason, "already_checked_in");
  }
  const logs = await prisma.activityLog.findMany({ where: { action: "check_in", accountId: account.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(
    logs.map((l) => (l.details as { admitted: number }).admitted),
    [2, 2],
    "each partial admit is in the activity log with its count",
  );
  // The offline manifest carries the admitted count.
  const { manifest } = await buildGateManifest();
  const entry = manifest.entries.find((e) => e.accountId === account.id && e.t === "qr");
  assert.equal(entry?.admitted, 4);
});

test("concurrent admits never exceed the headcount", async () => {
  const { account } = await makeBooking(fx, { passType: "FAMILY", headcount: 4 });
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => checkInAccount({ accountId: account.id, staff: fx.gate, deviceId: `tab-${i}`, count: 1 + (i % 2) })));
  const admitted = rs.reduce((n, r) => n + (r.ok ? r.admitted : 0), 0);
  assert.ok(admitted <= 4, `admitted ${admitted}`);
  const a = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
  assert.equal(a.admittedCount, admitted);
  assert.ok(a.admittedCount <= 4);
});

test("count must be a positive whole number", async () => {
  const { account } = await makeBooking(fx, { passType: "FAMILY", headcount: 3 });
  for (const count of [0, -1, 1.5]) {
    const r = await checkInAccount({ accountId: account.id, staff: fx.gate, count });
    assert.equal(!r.ok && r.reason, "bad_count");
  }
  assert.equal((await prisma.account.findUniqueOrThrow({ where: { id: account.id } })).status, "pending");
});

test("offline double admit: the second tablet's sync reports the extra people and raises an admin alert until acknowledged", async () => {
  const { account, booking } = await makeBooking(fx, { passType: "FAMILY", headcount: 4 });
  const at = new Date(Date.now() - 120_000);
  const a = await checkInAccount({ accountId: account.id, staff: fx.gate, deviceId: "tablet-A", offline: true, at, clientEventId: "11111111-1111-4111-8111-111111111111", count: 4 });
  assert.ok(a.ok && a.overflow === 0);
  const b = await checkInAccount({ accountId: account.id, staff: fx.gate, deviceId: "tablet-B", offline: true, at, clientEventId: "22222222-2222-4222-8222-222222222222", count: 4 });
  assert.equal(!b.ok && b.reason, "already_checked_in");
  const alert = await recordOfflineDoubleAdmit({ accountId: account.id, clientEventId: "22222222-2222-4222-8222-222222222222", extra: 4, staff: fx.gate, deviceId: "tablet-B", at });
  assert.ok(alert);
  // Re-syncing the same event doesn't duplicate the alert.
  assert.equal(await recordOfflineDoubleAdmit({ accountId: account.id, clientEventId: "22222222-2222-4222-8222-222222222222", extra: 4, staff: fx.gate, deviceId: "tablet-B", at }), null);
  const d = alert!.details as { ref: string; extra: number; tablets: string[]; headcount: number };
  assert.equal(d.ref, booking.ref);
  assert.equal(d.extra, 4);
  assert.equal(d.headcount, 4);
  assert.deepEqual(d.tablets.sort(), ["tablet-A", "tablet-B"]);

  let open = await openDoubleAdmitAlerts();
  assert.ok(open.some((x) => x.ref === booking.ref && x.extra === 4));
  assert.ok(await acknowledgeDoubleAdmit(alert!.id, fx.admin));
  open = await openDoubleAdmitAlerts();
  assert.ok(!open.some((x) => x.id === alert!.id));

  // A partly-admitted pass: an offline admit of 3 when only 2 were left admits 2 and reports 1 extra.
  const fam = await makeBooking(fx, { passType: "FAMILY", headcount: 4 });
  await checkInAccount({ accountId: fam.account.id, staff: fx.gate, count: 2 });
  const late = await checkInAccount({ accountId: fam.account.id, staff: fx.gate, offline: true, at: new Date(), clientEventId: "33333333-3333-4333-8333-333333333333", count: 3 });
  assert.ok(late.ok);
  assert.deepEqual([late.admitted, late.overflow, late.admittedTotal], [2, 1, 4]);
});
