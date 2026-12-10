/**
 * Demo seed. Dates are relative to "today" in America/Jamaica so the demo always looks live.
 * Run: npm run db:seed   (wipes demo data first!)
 */
import { PrismaClient, type PassType, type PayMethod, type Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { newAccountToken, newBookingRef, newViewKey, newWristbandCode } from "../src/lib/tokens";
import { addDays, creditExpiryInstant, dateToDb, jmDateString, jmInstant } from "../src/lib/time";
import { usdCentsToJmd } from "../src/lib/money";

const prisma = new PrismaClient();
const RATE = 160;
export const DEMO_PASSWORD = "irie2026";

// Deterministic PRNG so the seed is reproducible.
let s = 20261210;
const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));

const FIRST = ["Andre", "Shanice", "Marcus", "Kerry-Ann", "Devon", "Tamika", "Ricardo", "Simone", "Jordan", "Nadine", "Chris", "Emma", "Liam", "Olivia", "Noah", "Ava", "Sean", "Monique", "Damion", "Keisha", "Hannah", "Lucas", "Sophie", "Ethan", "Grace", "Omar", "Aaliyah", "Kemar", "Brianna", "Tyrone"];
const LAST = ["Brown", "Williams", "Campbell", "Thompson", "Clarke", "Reid", "Henry", "Gordon", "Smith", "Miller", "Johnson", "Taylor", "Wilson", "Anderson", "Lewis", "Walker", "Morgan", "Grant", "Bennett", "Wright", "Murphy", "Kelly", "Schmidt", "Dubois", "Rossi"];

const FOOD: [string, string, number, string?][] = [
  ["Hummus", "Starters", 1300],
  ["Falafel Plate (6 pcs)", "Starters", 1400],
  ["Beef Kibbeh (3 pcs)", "Starters", 1500],
  ["Chicken Shawarma Wrap", "Wraps", 1400],
  ["Beef Shawarma Wrap", "Wraps", 1600],
  ["Chicken Alfredo Pasta", "Pasta", 2000],
  ["Shrimp Alfredo", "Pasta", 2500],
  ["Classic Margherita Pizza", "Pizza", 1895],
  ["Sunny Beach Pizza", "Pizza", 3979],
  ["Baklava", "Dessert", 1000],
  ["Blue Mountain Coffee", "Coffee", 700],
];
const DRINKS: [string, string, number][] = [
  ["Dragon", "Beer", 750],
  ["Guinness", "Beer", 800],
  ["Classic Margarita", "Cocktails", 1400],
  ["Negroni", "Cocktails", 1400],
  ["Old Fashioned", "Cocktails", 1400],
];

async function main() {
  console.log("Wiping demo data…");
  // TRUNCATE bypasses the ledger's row-level append-only trigger (intended for demo resets only).
  await prisma.$executeRawUnsafe(
    `TRUNCATE "LedgerEntry","OrderItem","Order","Payment","SimTransaction","ScanLog","ActivityLog","EmailLog","Wristband","Account","Booking","MenuItem","User","Outlet","Settings","RateLimit" RESTART IDENTITY CASCADE`,
  );

  const today = jmDateString();
  const settings = await prisma.settings.create({ data: { id: 1, usdToJmdRate: RATE } });

  // --- Outlets (exactly these three)
  const marhaba = await prisma.outlet.create({ data: { slug: "marhaba", name: "Marhaba", venue: "MARHABA", kind: "restaurant", sortOrder: 1 } });
  const bar = await prisma.outlet.create({ data: { slug: "club-inn-bar", name: "Club Inn Bar", venue: "CLUB_INN", kind: "bar", sortOrder: 2 } });
  const club = await prisma.outlet.create({ data: { slug: "club-inn-night-club", name: "Club Inn Night Club", venue: "CLUB_INN", kind: "night_club", sortOrder: 3 } });

  // --- Menus: JMD = USD x rate rounded to the nearest 10; USD kept as reference.
  const menu: Record<string, Record<string, string>> = { [marhaba.id]: {}, [bar.id]: {}, [club.id]: {} };
  let order = 0;
  for (const [name, category, usd] of FOOD) {
    const m = await prisma.menuItem.create({ data: { outletId: marhaba.id, name, category, priceUsdCents: usd, priceJmd: usdCentsToJmd(usd, RATE), sortOrder: order++ } });
    menu[marhaba.id][name] = m.id;
  }
  for (const o of [marhaba, bar, club]) {
    let i = 100;
    for (const [name, category, usd] of DRINKS) {
      const m = await prisma.menuItem.create({ data: { outletId: o.id, name, category, priceUsdCents: usd, priceJmd: usdCentsToJmd(usd, RATE), is18Plus: true, sortOrder: i++ } });
      menu[o.id][name] = m.id;
    }
  }
  const price = async (id: string) => (await prisma.menuItem.findUniqueOrThrow({ where: { id } })).priceJmd;

  // --- Staff (password for all demo logins: irie2026)
  const pw = await bcrypt.hash(DEMO_PASSWORD, 10);
  const staffDefs: [string, string, Role, string | null][] = [
    ["dibbs@demo", "Mrs Dibbs", "super_admin", null],
    ["admin@demo", "Front Office Admin", "admin", null],
    ["gate@demo", "Gate Team", "gate_staff", null],
    ["marhaba.mgr@demo", "Marhaba Manager", "outlet_manager", marhaba.id],
    ["marhaba@demo", "Marhaba Server", "outlet_staff", marhaba.id],
    ["clubinn.mgr@demo", "Club Inn Manager", "outlet_manager", bar.id],
    ["clubinn.bar@demo", "Club Inn Bartender", "outlet_staff", bar.id],
    ["clubinn.club@demo", "Club Inn Night Club", "outlet_staff", club.id],
  ];
  const staff: Record<string, string> = {};
  for (const [email, name, role, outletId] of staffDefs) {
    const u = await prisma.user.create({ data: { email, name, role, outletId, passwordHash: pw } });
    staff[email] = u.id;
  }

  // --- Pre-printed wristband pool (unlinked)
  const freeBands: string[] = [];
  for (let i = 0; i < 60; i++) {
    const { code, codeHash } = newWristbandCode();
    await prisma.wristband.create({ data: { code, codeHash } });
    freeBands.push(code);
  }

  // --- Bookings
  let simCounter = 0;
  async function book(opts: {
    date: string;
    pass: PassType;
    headcount?: number;
    adults?: number;
    children?: number;
    name?: string;
    email?: string;
    method?: PayMethod;
    source?: "online" | "comp" | "paid_offline";
  }) {
    const name = opts.name ?? `${pick(FIRST)} ${pick(LAST)}`;
    const email = opts.email ?? `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`;
    const headcount = opts.pass === "BEACH" ? (opts.adults ?? 1) + (opts.children ?? 0) : opts.pass === "DAY" ? 1 : opts.headcount ?? 4;
    const adults = opts.pass === "BEACH" ? opts.adults ?? 1 : 0;
    const children = opts.pass === "BEACH" ? opts.children ?? 0 : 0;
    const amount =
      opts.pass === "FAMILY" ? settings.familyPassPriceJmd : opts.pass === "DAY" ? settings.dayPassPriceJmd : adults * settings.beachAdultPriceJmd + children * settings.beachChildPriceJmd;
    const credits = opts.pass === "FAMILY" ? settings.familyPassCredits : opts.pass === "DAY" ? settings.dayPassCredits : 0;
    const source = opts.source ?? "online";
    const method: PayMethod = source === "comp" ? "comp" : source === "paid_offline" ? "offline" : opts.method ?? (rnd() < 0.55 ? "wipay" : "lynk");
    const paidAt = jmInstant(addDays(opts.date, -int(1, 10)), `${String(int(8, 20)).padStart(2, "0")}:${String(int(0, 59)).padStart(2, "0")}`);
    const booking = await prisma.booking.create({
      data: {
        ref: newBookingRef(),
        viewKey: newViewKey(),
        passType: opts.pass,
        visitDate: dateToDb(opts.date),
        headcount,
        adults,
        children,
        customerName: name,
        email,
        phone: `876-${int(200, 999)}-${int(1000, 9999)}`,
        amountJmd: source === "comp" ? 0 : amount,
        creditsJmd: credits,
        status: "confirmed",
        source,
        paidAt: paidAt > new Date() ? new Date() : paidAt,
        createdById: source === "online" ? null : staff["admin@demo"],
        notes: source === "comp" ? "Guest list via WhatsApp" : source === "paid_offline" ? "Paid at front desk (guest list by email)" : null,
      },
    });
    const providerRef = method === "wipay" ? `WP${(++simCounter).toString(16).toUpperCase().padStart(16, "0")}` : method === "lynk" ? `LK${(++simCounter).toString(16).toUpperCase().padStart(16, "0")}` : null;
    const payment = await prisma.payment.create({
      data: {
        kind: "booking",
        method,
        provider: method === "wipay" ? "wipay" : method === "lynk" ? "lynk" : method,
        providerRef,
        status: "succeeded",
        amountJmd: booking.amountJmd,
        bookingId: booking.id,
        createdAt: booking.paidAt!,
        meta: providerRef ? { simulated: true, seeded: true } : undefined,
      },
    });
    if (providerRef) await prisma.simTransaction.create({ data: { provider: method, ref: providerRef, paymentId: payment.id, amountJmd: booking.amountJmd, status: "approved", detail: method === "wipay" ? { last4: "1111", brand: "Visa" } : { phone: "876555" + int(1000, 9999) } } });
    const { token, tokenHash } = newAccountToken();
    const account = await prisma.account.create({ data: { bookingId: booking.id, token, tokenHash, visitDate: booking.visitDate } });
    if (credits > 0) {
      await prisma.ledgerEntry.create({ data: { accountId: account.id, type: "purchase", amount: credits, note: "Pass credits", dedupeKey: `purchase:${booking.id}`, createdAt: booking.paidAt! } });
    }
    return { booking, account };
  }

  async function checkIn(accountId: string, bookingId: string, at: Date) {
    await prisma.account.update({ where: { id: accountId }, data: { status: "checked_in", checkedInAt: at, checkedInById: staff["gate@demo"] } });
    await prisma.activityLog.create({ data: { action: "check_in", staffId: staff["gate@demo"], accountId, bookingId, createdAt: at, deviceId: "gate-tablet-1", details: { offline: false } } });
  }

  async function charge(accountId: string, bookingId: string, outletId: string, staffEmail: string, items: [string, number][], at: Date) {
    const lines = await Promise.all(items.map(async ([n, q]) => ({ menuItemId: menu[outletId][n], name: n, qty: q, unitPriceJmd: await price(menu[outletId][n]) })));
    const total = lines.reduce((a, l) => a + l.qty * l.unitPriceJmd, 0);
    const o = await prisma.order.create({ data: { outletId, staffId: staff[staffEmail], accountId, totalJmd: total, method: "credits", createdAt: at, items: { create: lines } } });
    const p = await prisma.payment.create({ data: { kind: "order", method: "credits", provider: "ledger", status: "succeeded", amountJmd: total, orderId: o.id, outletId, staffId: staff[staffEmail], accountId, createdAt: at } });
    await prisma.ledgerEntry.create({ data: { accountId, type: "charge", amount: -total, outletId, staffId: staff[staffEmail], orderId: o.id, paymentId: p.id, note: lines.map((l) => `${l.qty}x ${l.name}`).join(", "), createdAt: at } });
    await prisma.activityLog.create({ data: { action: "charge", staffId: staff[staffEmail], outletId, accountId, bookingId, amountJmd: total, method: "credits", createdAt: at, details: { orderId: o.id, items: lines.map((l) => `${l.qty}x ${l.name}`) } } });
    return total;
  }

  async function sale(outletId: string, staffEmail: string, method: "card" | "lynk" | "cash", items: [string, number][], at: Date) {
    const lines = await Promise.all(items.map(async ([n, q]) => ({ menuItemId: menu[outletId][n], name: n, qty: q, unitPriceJmd: await price(menu[outletId][n]) })));
    const total = lines.reduce((a, l) => a + l.qty * l.unitPriceJmd, 0);
    const o = await prisma.order.create({ data: { outletId, staffId: staff[staffEmail], totalJmd: total, method, createdAt: at, items: { create: lines } } });
    await prisma.payment.create({ data: { kind: "order", method, provider: method === "card" ? "ncb_terminal" : method === "lynk" ? "lynk_qr" : "cash", status: "succeeded", amountJmd: total, orderId: o.id, outletId, staffId: staff[staffEmail], createdAt: at } });
    await prisma.activityLog.create({ data: { action: "sale", staffId: staff[staffEmail], outletId, amountJmd: total, method, createdAt: at, details: { orderId: o.id, items: lines.map((l) => `${l.qty}x ${l.name}`) } } });
  }

  async function topUp(accountId: string, bookingId: string, outletId: string, staffEmail: string, amount: number, method: "card" | "lynk" | "cash", at: Date) {
    const p = await prisma.payment.create({ data: { kind: "top_up", method, provider: method === "card" ? "ncb_terminal" : method === "lynk" ? "lynk_qr" : "cash", status: "succeeded", amountJmd: amount, accountId, outletId, staffId: staff[staffEmail], createdAt: at } });
    await prisma.ledgerEntry.create({ data: { accountId, type: "top_up", amount, outletId, staffId: staff[staffEmail], paymentId: p.id, note: `Top-up by ${method}`, createdAt: at } });
    await prisma.activityLog.create({ data: { action: "top_up", staffId: staff[staffEmail], outletId, accountId, bookingId, amountJmd: amount, method, createdAt: at } });
  }

  const at = (date: string, hhmm: string) => jmInstant(date, hhmm.split(":").map((x) => x.padStart(2, "0")).join(":"));
  const now = new Date();
  const clampPast = (d: Date) => (d > now ? new Date(now.getTime() - 60_000) : d);

  // Past 3 days: checked in, spent some credits, leftovers expired at 5 PM.
  for (let back = 3; back >= 1; back--) {
    const d = addDays(today, -back);
    const n = int(8, 14);
    for (let i = 0; i < n; i++) {
      const pass = pick(["FAMILY", "DAY", "BEACH", "FAMILY"] as PassType[]);
      const { booking, account } = await book({ date: d, pass, headcount: int(2, 4), adults: int(1, 3), children: int(0, 2) });
      await checkIn(account.id, booking.id, at(d, `${int(9, 11)}:${String(int(0, 59)).padStart(2, "0")}`));
      if (booking.creditsJmd > 0) {
        const spent = await charge(account.id, booking.id, marhaba.id, "marhaba@demo", [["Hummus", 1], [pick(["Chicken Shawarma Wrap", "Falafel Plate (6 pcs)", "Sunny Beach Pizza"]), int(1, 2)], ["Dragon", int(1, 2)]], at(d, "13:15"));
        let bal = booking.creditsJmd - spent;
        if (rnd() < 0.5 && bal > 2000) bal -= await charge(account.id, booking.id, bar.id, "clubinn.bar@demo", [["Classic Margarita", 1]], at(d, "15:40"));
        if (bal > 0) await prisma.ledgerEntry.create({ data: { accountId: account.id, type: "expiry", amount: -bal, note: "Unused credits expired at 17:00", dedupeKey: `expiry:${account.id}`, createdAt: at(d, "17:00") } });
      }
      await prisma.account.update({ where: { id: account.id }, data: { status: "expired", expiredAt: at(addDays(d, 1), "00:05") } });
    }
    await sale(club.id, "clubinn.club@demo", "card", [["Guinness", 4], ["Negroni", 2]], at(d, "22:30"));
    await sale(club.id, "clubinn.club@demo", "lynk", [["Dragon", 6]], at(d, "23:10"));
    await sale(bar.id, "clubinn.bar@demo", "cash", [["Old Fashioned", 1]], at(d, "19:45"));
    await prisma.activityLog.create({ data: { action: "expiry_run", amountJmd: 0, createdAt: at(d, "17:00"), details: { scheduled: true } } });
  }

  // TODAY
  const campbell = await book({ date: today, pass: "FAMILY", headcount: 4, name: "Campbell Family", email: "campbell.family@example.com", method: "wipay" });
  await checkIn(campbell.account.id, campbell.booking.id, clampPast(at(today, "09:20")));
  for (const [idx, label] of [[0, "Mom"], [1, "Dad"]] as const) {
    const code = freeBands.shift()!;
    const linkedAt = clampPast(at(today, "09:22"));
    const w = await prisma.wristband.update({ where: { code }, data: { accountId: campbell.account.id, label, linkedAt, linkedById: staff["gate@demo"] } });
    await prisma.activityLog.create({ data: { action: "wristband_link", staffId: staff["gate@demo"], accountId: campbell.account.id, bookingId: campbell.booking.id, createdAt: linkedAt, details: { wristbandId: w.id, member: idx + 1 } } });
  }
  await charge(campbell.account.id, campbell.booking.id, marhaba.id, "marhaba@demo", [["Chicken Shawarma Wrap", 2], ["Blue Mountain Coffee", 2]], clampPast(at(today, "10:30")));

  const solo = await book({ date: today, pass: "DAY", name: "Olivia Schmidt", email: "olivia.schmidt@example.com", method: "lynk" });
  await checkIn(solo.account.id, solo.booking.id, clampPast(at(today, "10:05")));
  await topUp(solo.account.id, solo.booking.id, bar.id, "clubinn.bar@demo", 3000, "lynk", clampPast(at(today, "11:00")));
  await charge(solo.account.id, solo.booking.id, bar.id, "clubinn.bar@demo", [["Negroni", 1], ["Dragon", 1]], clampPast(at(today, "11:05")));

  // Not checked in yet (for the gate demo)
  await book({ date: today, pass: "FAMILY", headcount: 3, name: "Kemar Reid", email: "kemar.reid@example.com", method: "lynk" });
  await book({ date: today, pass: "BEACH", adults: 2, children: 2, name: "Simone Clarke", email: "simone.clarke@example.com", method: "wipay" });
  await book({ date: today, pass: "DAY", name: "Front-desk Guest", source: "paid_offline" });
  for (let i = 0; i < 18; i++) {
    const pass = pick(["FAMILY", "DAY", "BEACH"] as PassType[]);
    const { booking, account } = await book({ date: today, pass, headcount: int(2, 4), adults: int(1, 3), children: int(0, 2) });
    if (rnd() < 0.55) await checkIn(account.id, booking.id, clampPast(at(today, `${int(9, 11)}:${String(int(10, 59))}`)));
    void booking;
  }
  await sale(marhaba.id, "marhaba@demo", "card", [["Sunny Beach Pizza", 1], ["Guinness", 2]], clampPast(at(today, "12:10")));
  await sale(marhaba.id, "marhaba@demo", "lynk", [["Hummus", 1], ["Baklava", 2]], clampPast(at(today, "12:40")));

  // NEXT 13 DAYS
  const FULL_DAY = addDays(today, 5);
  for (let d = 1; d <= 13; d++) {
    const date = addDays(today, d);
    if (date === FULL_DAY) {
      // Exactly 200 people: 40 Family Passes x4 (160) + 20 Single Day Passes + 10 Beach Entry x2 (20)
      for (let i = 0; i < 40; i++) await book({ date, pass: "FAMILY", headcount: 4, method: i % 2 ? "lynk" : "wipay" });
      for (let i = 0; i < 20; i++) await book({ date, pass: "DAY", method: i % 3 ? "wipay" : "lynk" });
      for (let i = 0; i < 9; i++) await book({ date, pass: "BEACH", adults: 1, children: 1 });
      await book({ date, pass: "BEACH", adults: 2, children: 0, name: "Wedding Party Guest List", source: "comp" });
      continue;
    }
    let people = 0;
    const target = int(15, 110);
    while (people < target) {
      const pass = pick(["FAMILY", "FAMILY", "DAY", "BEACH"] as PassType[]);
      const r = await book({ date, pass, headcount: int(2, 4), adults: int(1, 4), children: int(0, 2), source: rnd() < 0.06 ? "paid_offline" : rnd() < 0.04 ? "comp" : "online" });
      people += r.booking.headcount;
    }
  }

  // A tomorrow booking with a known name (demonstrates "not valid until <date>")
  await book({ date: addDays(today, 1), pass: "DAY", name: "Early Bird Tester", email: "early.bird@example.com", method: "wipay" });

  const counts = {
    bookings: await prisma.booking.count(),
    people_full_day: (await prisma.booking.aggregate({ where: { visitDate: dateToDb(FULL_DAY) }, _sum: { headcount: true } }))._sum.headcount,
    full_day: FULL_DAY,
    wristbands_free: freeBands.length,
    expires_today_at: creditExpiryInstant(today, settings.creditExpiryTime).toISOString(),
  };
  console.log("Seeded:", counts);
  console.log(`Demo logins (password "${DEMO_PASSWORD}"):`, staffDefs.map((d) => `${d[0]} (${d[2]})`).join(", "));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
