#!/usr/bin/env node
/**
 * End-to-end run of the README demo script, in a real browser (Playwright / Chromium).
 *
 *   BASE_URL=http://localhost:3000 node scripts/e2e-demo.mjs      (or: npm run test:e2e)
 *
 * Needs a running server with the seeded demo data (npm run db:seed) and DEMO_MODE on.
 * It CHANGES that database (new bookings, check-ins, sales, and it expires today's credits),
 * so point it at a scratch/demo database, not a live one.
 *
 * Env: BASE_URL (default http://localhost:3000), DEMO_PASSWORD (default irie2026),
 *      HEADED=1 to watch it, SLOWMO=<ms>, SHOTS=<dir> for failure screenshots (default: OS temp dir).
 *
 * Every code the script uses is read the way staff would read it: the booking QR is decoded from
 * the confirmation page's QR image and the wristband codes from Admin > Wristbands > Print, using
 * the same html5-qrcode decoder the staff scanners use.
 */
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const PASSWORD = process.env.DEMO_PASSWORD || "irie2026";
const SHOTS = process.env.SHOTS || tmpdir();
const QR_LIB = fileURLToPath(new URL("../node_modules/html5-qrcode/html5-qrcode.min.js", import.meta.url));
const TIMEOUT = 30_000;

const results = [];
let failed = false;

function jmToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Jamaica", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function jmHhmm() {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "America/Jamaica", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}
const digits = (s) => Number(String(s).replace(/[^\d-]/g, ""));

/** Run a step; once one fails, later steps are skipped (they depend on each other). */
async function step(name, fn, pages = []) {
  if (failed) {
    results.push({ name, status: "SKIP" });
    console.log(`SKIP  ${name}`);
    return;
  }
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, status: "PASS" });
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (e) {
    failed = true;
    results.push({ name, status: "FAIL" });
    console.log(`FAIL  ${name}\n      ${(e && e.message ? e.message : String(e)).split("\n").slice(0, 6).join("\n      ")}`);
    for (const [i, p] of pages.entries()) {
      try {
        const file = join(SHOTS, `sbi-e2e-${results.length}-${i}.png`);
        await p.screenshot({ path: file, fullPage: true });
        console.log(`      screenshot: ${file}`);
      } catch {
        /* page may be gone */
      }
    }
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** Decode a QR code drawn on the page (an <img> or an inline <svg>) with html5-qrcode. */
async function decodeQr(page, locator) {
  await locator.waitFor({ timeout: TIMEOUT });
  const handle = await locator.elementHandle();
  if (!(await page.evaluate(() => !!window.__Html5QrcodeLibrary__))) await page.addScriptTag({ path: QR_LIB });
  return page.evaluate(async (el) => {
    const src =
      el.tagName.toLowerCase() === "img"
        ? el.src
        : URL.createObjectURL(new Blob([(el.tagName.toLowerCase() === "svg" ? el : el.querySelector("svg")).outerHTML], { type: "image/svg+xml" }));
    const img = new Image();
    img.src = src;
    await img.decode();
    let host = document.getElementById("e2e-qr-host");
    if (!host) {
      host = document.createElement("div");
      host.id = "e2e-qr-host";
      host.style.display = "none";
      document.body.appendChild(host);
    }
    const reader = new window.__Html5QrcodeLibrary__.Html5Qrcode("e2e-qr-host", false);
    const w = img.naturalWidth || 300;
    // Integer scale factors keep the modules square; try a few sizes in case one doesn't decode.
    let lastErr;
    for (const target of [400, 600, 300, 800]) {
      const scale = Math.max(1, Math.round(target / w));
      const size = w * scale;
      const pad = Math.round(size / 8);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size + pad * 2;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, pad, pad, size, size);
      const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
      try {
        return await reader.scanFile(new File([blob], "qr.png", { type: "image/png" }), false);
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr;
  }, handle);
}

async function login(browser, email, viewport = { width: 1180, height: 820 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.setDefaultTimeout(TIMEOUT);
  await page.goto(`${BASE}/staff/login`);
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/staff/login"), { timeout: TIMEOUT }), page.click("button[type=submit]")]);
  return page;
}

/** Patron booking wizard, from /book?pass=… to the provider's hosted page. */
async function bookToPayment(page, { pass, people, name, email, phone, provider }) {
  await page.goto(`${BASE}/book?pass=${pass}`);
  await page.getByRole("heading", { name: "Pick your date" }).waitFor();
  const today = jmToday();
  const day = page.locator(`button[data-date="${today}"]`);
  await day.waitFor();
  assert(await day.isEnabled(), `Today (${today}) is not bookable in the calendar (full or outside the window).`);
  await day.click();
  await page.getByRole("button", { name: /Next: people/ }).click();
  if (pass === "family") {
    const more = page.getByRole("button", { name: "More: People on this Family Pass" });
    const value = () => page.locator('[role="group"]').first().innerText();
    for (let i = 0; i < 4 && digits(await value()) < people; i++) await more.click();
    assert(digits(await value()) === people, `Could not set the headcount to ${people}.`);
  }
  await page.getByRole("button", { name: /Next: your details/ }).click();
  await page.fill("#bk-name", name);
  await page.fill("#bk-email", email);
  await page.fill("#bk-phone", phone);
  await page.getByRole("button", { name: /Next: review & pay/ }).click();
  await page.locator(`#pay-${provider}`).check();
  const agree = page.getByRole("checkbox", { name: /credits expire/i });
  if (await agree.count()) await agree.check();
  await Promise.all([page.waitForURL(new RegExp(`/pay/${provider}/`), { timeout: TIMEOUT }), page.getByRole("button", { name: /^Pay J\$/ }).click()]);
}

async function confirmationQr(page) {
  await page.waitForURL(/\/booking\/SBI-[A-Z0-9]+\?k=/, { timeout: TIMEOUT });
  await page.getByRole("heading", { name: /You.re\s+booked!/ }).waitFor();
  const ref = page.url().match(/\/booking\/(SBI-[A-Z0-9]+)/)[1];
  const qrText = await decodeQr(page, page.getByRole("img", { name: `QR code for booking ${ref}` }));
  assert(/\/q\/SBI1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/.test(qrText), `Unexpected QR content: ${qrText}`);
  return { ref, qrText };
}

/** Tap a menu tile on the POS, switching category tabs until it is visible. */
async function addItem(page, name) {
  const tile = page.getByTestId(`tile-${name}`);
  if (!(await tile.isVisible())) {
    for (const tab of await page.getByRole("tablist", { name: "Menu categories" }).getByRole("tab").all()) {
      await tab.click();
      if (await tile.isVisible()) break;
    }
  }
  await tile.click();
}

/** Type a code into the scanner's manual box (what a handheld scanner or the camera would deliver). */
async function scanAt(page, code) {
  const input = page.getByPlaceholder("Type or paste code").first();
  await input.fill(code);
  const go = page.locator("form", { has: input }).locator("button[type=submit]");
  await go.click(); // waits until the scanner is not paused
}

async function main() {
  console.log(`Sunny Beach Inn demo e2e against ${BASE}  (Jamaica ${jmToday()} ${jmHhmm()})\n`);
  assert(existsSync(QR_LIB), `Missing ${QR_LIB} — run npm install.`);
  const browser = await chromium.launch({ headless: !process.env.HEADED, slowMo: Number(process.env.SLOWMO || 0) });
  const stamp = Date.now().toString(36);
  const family = { pass: "family", people: 3, name: "Ann Tourist", email: `ann.${stamp}@example.com`, phone: "+1 305 555 0142", provider: "wipay" };
  const local = { pass: "day", people: 1, name: "Shanice Local", email: `shanice.${stamp}@example.com`, phone: "876-555-0177", provider: "lynk" };
  const s = {};

  try {
    await step("0. Server is up, demo mode on, before today's credit expiry time", async () => {
      const r = await fetch(`${BASE}/`);
      assert(r.ok, `GET / returned ${r.status}`);
      s.admin = await login(browser, "dibbs@demo");
      const st = await s.admin.evaluate(async () => (await fetch("/api/admin/expiry", { cache: "no-store" })).json());
      assert(st.demoMode, "DEMO_MODE must be on for the demo (the 5 PM expiry button is demo-only).");
      assert(jmHhmm() < st.expiryTime, `It's ${jmHhmm()} in Jamaica, past today's credit expiry (${st.expiryTime}). Run before then, or set a later expiry in Admin > Settings.`);
      return `expiry at ${st.expiryTime}`;
    });

    await step("1. Setup: two pre-printed wristbands from Admin > Wristbands > Print", async () => {
      const p = s.admin;
      await p.goto(`${BASE}/admin/wristbands/print`);
      s.bands = [];
      for (const n of [1, 2]) s.bands.push(await decodeQr(p, p.getByRole("img", { name: `Wristband code ${n}`, exact: true })));
      assert(s.bands.every((b) => /^SBW1\./.test(b)) && s.bands[0] !== s.bands[1], `Bad wristband codes: ${s.bands}`);
      return s.bands.map((b) => b.slice(5, 9)).join(", ");
    });

    s.tourist = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true })).newPage();
    s.tourist.setDefaultTimeout(TIMEOUT);

    await step("2. Tourist buys a Family Pass (3 people, today) by card on WiPay; confirmation shows the QR", async () => {
      const p = s.tourist;
      await bookToPayment(p, family);
      await p.getByRole("button", { name: /Approves/ }).click(); // demo test card 4111 1111 1111 1111
      await p.getByRole("button", { name: /^Pay J\$9,000/ }).click();
      await p.getByText("Payment approved").waitFor();
      Object.assign(family, await confirmationQr(p));
      const body = await p.locator("body").innerText();
      assert(/Family Pass/.test(body) && /Card \(WiPay\)|WiPay/i.test(body), "Confirmation page is missing the pass or payment method.");
      return `${family.ref}`;
    }, [s.tourist]);

    await step("3. Confirmation email with the QR is in Admin > Emails (outbox)", async () => {
      const p = s.admin;
      await p.goto(`${BASE}/admin/emails?q=${encodeURIComponent(family.email)}`);
      await p.getByText(family.ref).first().waitFor();
      const html = await p.content();
      assert(html.includes("data:image/png;base64"), "The email preview has no QR image.");
      assert(/You(&#x27;|')re booked/.test(html), "The email preview is missing the headline.");
      return "email logged with inline QR";
    }, [s.admin]);

    await step("4. A local buys a Single Day Pass with Lynk (used for the offline gate test)", async () => {
      const p = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })).newPage();
      p.setDefaultTimeout(TIMEOUT);
      await bookToPayment(p, local);
      await p.getByText("Lynk needs a Jamaican Lynk account").waitFor();
      await p.fill("#lynk-phone", "8765550177");
      await p.getByRole("button", { name: "Send payment request" }).click();
      await p.getByRole("button", { name: "Simulate: approve in Lynk app" }).click();
      Object.assign(local, await confirmationQr(p));
      await p.context().close();
      return local.ref;
    }, [s.tourist]);

    await step("5. gate@demo scans the Family Pass QR and checks the family in", async () => {
      s.gate = await login(browser, "gate@demo");
      const p = s.gate;
      await p.goto(`${BASE}/staff/gate`);
      await p.getByText(/Offline list:.*codes/).waitFor();
      await p.getByText("● ONLINE").waitFor();
      await scanAt(p, family.qrText);
      await p.getByText(family.name).first().waitFor();
      await p.getByRole("button", { name: "CHECK IN", exact: true }).click();
      await p.getByText(/Checked in \d/).first().waitFor();
      return "checked in online";
    }, [s.gate]);

    await step("6. Offline check-in: 'Simulate offline', check the Lynk guest in from the cached list, then sync", async () => {
      const p = s.gate;
      await p.getByRole("button", { name: "Simulate offline" }).click();
      await p.getByText("● OFFLINE").waitFor();
      await scanAt(p, local.qrText);
      await p.getByText(local.name).first().waitFor();
      await p.getByText("VALID TODAY · OFFLINE").waitFor();
      await p.getByRole("button", { name: "CHECK IN (OFFLINE)" }).click();
      await p.getByText("QUEUED — WILL SYNC").first().waitFor();
      await p.getByLabel("1 check-ins waiting to sync").waitFor();
      await p.getByRole("button", { name: /Simulating offline/ }).click(); // back online -> auto sync
      await p.getByText("● ONLINE").waitFor();
      const panel = p.getByRole("region", { name: "Offline sync" });
      if (!(await panel.getByText("Synced").count())) {
        const sync = p.getByRole("button", { name: "Sync now" });
        if (await sync.isEnabled()) await sync.click();
      }
      await panel.getByText("Synced").first().waitFor();
      await p.getByLabel("0 check-ins waiting to sync").waitFor();
      // The server agrees: an online lookup now shows the guest as checked in.
      await p.waitForTimeout(2700); // scanner ignores the same code for 2.5 s
      await scanAt(p, local.qrText);
      await p.getByText(/Checked in \d/).first().waitFor();
      return "queued offline, synced";
    }, [s.gate]);

    await step("7. Link 2 wristbands to the Family Pass at the gate", async () => {
      const p = s.gate;
      await scanAt(p, family.qrText);
      await p.getByText(family.name).first().waitFor();
      await p.getByRole("button", { name: /Link wristbands \(3 left\)/ }).click();
      const panel = p.getByRole("region", { name: "Wristbands" });
      for (const [i, band] of s.bands.entries()) {
        await panel.getByText(new RegExp(`${i} / 3 linked`, "i")).waitFor();
        await p.waitForTimeout(300); // let the panel settle (it clears the label after each link)
        await p.fill("#band-label", i === 0 ? "Ann" : "Kid 1");
        await scanAt(p, band);
        await panel.getByText(new RegExp(`${i + 1} / 3 linked`, "i")).waitFor();
        await panel.getByText(i === 0 ? "Ann" : "Kid 1", { exact: true }).waitFor();
      }
      await p.getByRole("button", { name: "Done linking" }).click();
      await p.getByRole("button", { name: /Link wristbands \(1 left\)/ }).waitFor();
      return "2 bands linked, 1 left";
    }, [s.gate]);

    await step("8. marhaba@demo charges Hummus + a Dragon on credits via a wristband", async () => {
      s.marhaba = await login(browser, "marhaba@demo");
      const p = s.marhaba;
      await p.goto(`${BASE}/staff/pos/marhaba`);
      await addItem(p, "Hummus");
      await addItem(p, "Dragon");
      const total = digits(await p.getByTestId("order-total").innerText());
      assert(total === 3280, `Order total ${total}, expected 3,280 (Hummus 2,080 + Dragon 1,200).`);
      await p.getByTestId("charge").click();
      await p.getByTestId("method-credits").click();
      await scanAt(p, s.bands[0]);
      await p.getByText(family.name).first().waitFor();
      await p.getByTestId("confirm-charge").click();
      await p.getByTestId("new-order").waitFor();
      const body = await p.locator("body").innerText();
      assert(body.includes("5,720"), "Balance after the charge should be J$5,720.");
      return "J$3,280 charged, J$5,720 left";
    }, [s.marhaba]);

    await step("9. clubinn.bar@demo tops up J$5,000 by Lynk at Club Inn Bar", async () => {
      s.club = await login(browser, "clubinn.bar@demo");
      const p = s.club;
      await p.goto(`${BASE}/staff/pos/club-inn-bar`);
      await p.getByTestId("mode-topup").click();
      await scanAt(p, s.bands[1]);
      await p.getByText(family.name).first().waitFor();
      await p.fill("#topup-amount", "5000");
      await p.getByTestId("topup-method-lynk").click();
      await p.getByTestId("topup-ref").fill("LYNK-DEMO-" + stamp.toUpperCase());
      await p.getByTestId("topup-confirm").click();
      await p.getByText("CREDITS ADDED").waitFor();
      const body = await p.locator("body").innerText();
      assert(body.includes("10,720"), "Balance after the top-up should be J$10,720.");
      return "balance J$10,720";
    }, [s.club]);

    await step("10. dibbs@demo runs the demo 5 PM expiry; the board shows the credits expired", async () => {
      const p = s.admin;
      await p.goto(`${BASE}/admin`);
      const before = digits(await p.getByTestId("credits-expired").innerText());
      p.once("dialog", (d) => d.accept());
      await p.getByRole("button", { name: /expiry now \(demo\)/ }).click();
      await p.getByText(/Expired [\d,]+ credits on \d+ account/).waitFor();
      await p.getByText("Today's expiry has run").waitFor();
      await p.waitForFunction((b) => Number(document.querySelector('[data-testid="credits-expired"]')?.textContent?.replace(/[^\d]/g, "") ?? 0) >= b + 10720, before);
      const after = digits(await p.getByTestId("credits-expired").innerText());
      return `expired today: ${before.toLocaleString()} -> ${after.toLocaleString()}`;
    }, [s.admin]);

    await step("11. After expiry the wristband can't spend credits any more", async () => {
      const p = s.marhaba;
      await p.getByTestId("new-order").click();
      await addItem(p, "Dragon");
      await p.getByTestId("charge").click();
      await p.getByTestId("method-credits").click();
      await scanAt(p, s.bands[0]);
      // A forced (demo) expiry zeroes the balance before the clock reaches 5 PM, so the till shows
      // "not enough credits"; after the real expiry time it says the credits have expired.
      await p.getByText(/NOT ENOUGH CREDITS|Credits have expired/i).first().waitFor();
      assert(!(await p.getByTestId("confirm-charge").isVisible()), "The charge button should not be offered.");
      return "credits refused after expiry";
    }, [s.marhaba]);
  } finally {
    await browser.close();
  }

  const pass = results.filter((r) => r.status === "PASS").length;
  console.log(`\n${pass}/${results.length} steps passed${failed ? " — FAILED" : ""}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
