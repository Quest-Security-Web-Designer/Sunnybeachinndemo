import { test } from "node:test";
import assert from "node:assert/strict";
import { deviceLabel, formatActivityDetails } from "../src/lib/activity-format";

const RAW = /\[object Object\]|\{"|\d{4}-\d{2}-\d{2}T\d{2}/;

test("settings_update reads as before → after", () => {
  const s = formatActivityDetails("settings_update", {
    before: { dailyCapacity: 202, creditExpiryTime: "17:00", enabledProviders: ["lynk"], familyPassPriceJmd: 8000 },
    after: { dailyCapacity: 200, creditExpiryTime: "18:30", enabledProviders: ["lynk", "wipay"], familyPassPriceJmd: 8500 },
  });
  assert.match(s, /Daily capacity 202 → 200/);
  assert.match(s, /Credit expiry time 5:00 PM → 6:30 PM/);
  assert.match(s, /Online payments Lynk → Lynk \+ WiPay/);
  assert.match(s, /Family Pass price J\$8,000 → J\$8,500/);
  assert.doesNotMatch(s, RAW);
});

test("staff_update names roles and outlets, hides ids", () => {
  const s = formatActivityDetails(
    "staff_update",
    {
      userId: "ckabc1234567890",
      email: "marhaba@demo",
      changes: { role: { from: "outlet_staff", to: "gate_staff" }, outletId: { from: "out_1", to: null }, active: { from: true, to: false }, passwordReset: true },
    },
    { outlets: { out_1: "Marhaba" } },
  );
  assert.equal(s, "marhaba@demo: Role Outlet staff → Gate staff, Outlet Marhaba → none, Deactivated, Password reset");
  assert.doesNotMatch(s, /ckabc|out_1/);
  assert.doesNotMatch(s, RAW);
});

test("menu reprice summarises the batch", () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ itemId: `id${i}`, name: `Item ${i}`, from: 1000 + i, to: 1100 + i }));
  const s = formatActivityDetails("menu_update", { op: "reprice_from_usd", rate: 160, items });
  assert.match(s, /^Repriced 12 items at J\$160\/US\$/);
  assert.match(s, /Item 0 J\$1,000 → J\$1,100/);
  assert.match(s, /\+9 more/);
  assert.doesNotMatch(s, RAW);
  assert.doesNotMatch(s, /id\d/);
  const u = formatActivityDetails("menu_update", { op: "update", itemId: "x1", name: "Red Stripe", changes: { priceJmd: { from: 600, to: 650 }, active: { from: true, to: false } } });
  assert.equal(u, "Updated Red Stripe: Price J$600 → J$650, On menu yes → no");
});

test("check-in reads like 'Family Pass · 3 people · online'", () => {
  const s = formatActivityDetails("check_in", { offline: false, headcount: 3, admitted: 3, admittedTotal: 3, partial: false, additional: false, passType: "FAMILY", at: "2026-12-11T21:52:00.000Z" });
  assert.equal(s, "Family Pass · 3 people · online");
  const late = formatActivityDetails("check_in", {
    lateSync: "LATE SYNC: received 42 min after the admit",
    claimedAt: "2026-12-11T21:10:00.000Z",
    receivedAt: "2026-12-11T21:52:00.000Z",
    offline: true,
    headcount: 4,
    admitted: 2,
    admittedTotal: 2,
    partial: true,
    additional: false,
    passType: "FAMILY",
    at: "2026-12-11T21:10:00.000Z",
  });
  assert.match(late, /^LATE SYNC/);
  assert.match(late, /partial: 2 of 4 in/);
  assert.match(late, /offline · admitted 4:10/);
  assert.doesNotMatch(late, RAW);
});

test("other actions never leak raw JSON, ISO times or ids", () => {
  const cases: [string, unknown][] = [
    ["sale", { orderId: "o1", paymentId: "p1", items: ["2x Jerk Chicken", "1x Ting"] }],
    ["offline_double_admit", { ref: "SBI-1", name: "Campbell", headcount: 4, extra: 2, tablets: ["dev-abcdef12", "unknown"], earlierBy: ["Gate"], offlineAt: "2026-12-11T20:00:00.000Z" }],
    ["booking_cancel", { reason: "Rain", refundDue: "REFUND DUE J$8,000 (manual, lynk)" }],
    ["expiry_run", { expiredAccounts: 3, expiredCredits: 4500, accountsMarkedExpired: 3, forced: true }],
    ["mystery", { nested: { a: { b: 1 }, when: "2026-12-11T20:00:00Z", fooId: "x" }, list: [{ name: "A", id: "1" }, { label: "B" }] }],
  ];
  for (const [a, d] of cases) {
    const s = formatActivityDetails(a, d as never);
    assert.ok(s.length > 0, a);
    assert.doesNotMatch(s, RAW, `${a}: ${s}`);
  }
  assert.match(formatActivityDetails("booking_cancel", { reason: "Rain", refundDue: "REFUND DUE J$8,000" }), /^REFUND DUE/);
  assert.equal(deviceLabel("dev-abcdef12"), "Tablet EF12");
  assert.equal(deviceLabel(null), "");
});
