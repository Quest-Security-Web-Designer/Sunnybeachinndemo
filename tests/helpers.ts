/**
 * Shared fixtures for the node:test suite. Tests run against the SEPARATE test database set up by
 * tests/run.mjs (never the demo DB). Every test file calls resetDb() + seedFixture() first.
 */
import type { PassType } from "@prisma/client";
import { prisma } from "../src/lib/db";
import { createManualBooking } from "../src/lib/bookings";
import { checkInAccount } from "../src/lib/gate";
import type { SessionUser } from "../src/lib/roles";
import { addDays, jmDateString } from "../src/lib/time";
import { newWristbandCode, qrPayload } from "../src/lib/tokens";

export { prisma };

const dbName = new URL(process.env.DATABASE_URL ?? "postgresql://x/none").pathname.slice(1);
if (!dbName.endsWith("_test")) {
  throw new Error(`Tests must run against a *_test database (got "${dbName}"). Use "npm test".`);
}

/** Wipe every table. TRUNCATE does not fire the ledger's row-level append-only trigger. */
export async function resetDb() {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = rows.map((r) => `"public"."${r.tablename}"`).join(", ");
  if (list) await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

export type Fixture = {
  today: string;
  marhaba: { id: string; slug: string };
  clubBar: { id: string; slug: string };
  hummus: { id: string; priceJmd: number };
  dragon: { id: string; priceJmd: number };
  admin: SessionUser;
  gate: SessionUser;
  marhabaStaff: SessionUser;
  clubStaff: SessionUser;
};

async function user(email: string, role: SessionUser["role"], outletId: string | null = null): Promise<SessionUser> {
  const u = await prisma.user.create({ data: { email, name: email.split("@")[0], passwordHash: "x", role, outletId } });
  return { id: u.id, email: u.email, name: u.name, role: u.role, outletId: u.outletId };
}

/**
 * Settings use a 23:59 credit expiry so charges work whenever the suite runs (the expiry tests switch
 * it to 00:00 explicitly). Running the suite in the minute 23:59-00:00 Jamaica time may flake.
 */
export async function seedFixture(): Promise<Fixture> {
  await prisma.settings.create({ data: { id: 1, creditExpiryTime: "23:59" } });
  const marhaba = await prisma.outlet.create({ data: { slug: "marhaba", name: "Marhaba", venue: "MARHABA", kind: "restaurant" } });
  const clubBar = await prisma.outlet.create({ data: { slug: "club-inn-bar", name: "Club Inn Bar", venue: "CLUB_INN", kind: "bar" } });
  const hummus = await prisma.menuItem.create({ data: { outletId: marhaba.id, name: "Hummus", category: "Starters", priceJmd: 2080, priceUsdCents: 1300 } });
  const dragon = await prisma.menuItem.create({ data: { outletId: marhaba.id, name: "Dragon", category: "Beer", priceJmd: 1200, priceUsdCents: 750, is18Plus: true } });
  return {
    today: jmDateString(),
    marhaba,
    clubBar,
    hummus,
    dragon,
    admin: await user("admin@test", "admin"),
    gate: await user("gate@test", "gate_staff"),
    marhabaStaff: await user("marhaba@test", "outlet_staff", marhaba.id),
    clubStaff: await user("club@test", "outlet_staff", clubBar.id),
  };
}

let seq = 0;

/** A confirmed booking + account (created the same way the admin "manual booking" screen does). */
export async function makeBooking(
  fx: Fixture,
  opts: { passType?: PassType; headcount?: number; adults?: number; children?: number; date?: string; checkIn?: boolean } = {},
) {
  const passType = opts.passType ?? "FAMILY";
  const booking = await createManualBooking({
    staff: fx.admin,
    passType,
    visitDate: opts.date ?? fx.today,
    headcount: opts.headcount ?? (passType === "FAMILY" ? 2 : 1),
    adults: opts.adults ?? (passType === "BEACH" ? 1 : undefined),
    children: opts.children,
    name: `Test Guest ${++seq}`,
    email: `guest${seq}@example.com`,
    phone: "876-555-0100",
    source: "paid_offline",
  });
  const account = await prisma.account.findUniqueOrThrow({ where: { bookingId: booking.id } });
  if (opts.checkIn) {
    const r = await checkInAccount({ accountId: account.id, staff: fx.gate, deviceId: "test-gate" });
    if (!r.ok) throw new Error(`check-in failed: ${r.reason}`);
  }
  return { booking, account, qr: qrPayload(account.token) };
}

/** Pre-printed (unlinked) wristbands. */
export async function makeWristbands(n: number) {
  const out: { id: string; code: string }[] = [];
  for (let i = 0; i < n; i++) {
    const { code, codeHash } = newWristbandCode();
    out.push(await prisma.wristband.create({ data: { code, codeHash }, select: { id: true, code: true } }));
  }
  return out;
}

export async function setExpiryTime(hhmm: string) {
  await prisma.settings.update({ where: { id: 1 }, data: { creditExpiryTime: hhmm } });
}

export const tomorrow = () => addDays(jmDateString(), 1);

/** Unique device id per call, so the per-device scan rate limit never interferes between tests. */
export const device = () => `test-device-${Math.random().toString(36).slice(2, 10)}`;
