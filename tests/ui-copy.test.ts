import { test } from "node:test";
import assert from "node:assert/strict";
import { prisma, resetDb } from "./helpers";
import { getSettings } from "../src/lib/settings";
import { creditValueLine } from "../src/lib/pass-value";
import { waitPhrase } from "../src/lib/wait-phrase";

test("rate-limit waits are phrased in minutes, not seconds", () => {
  assert.equal(waitPhrase(664), "about 12 minutes");
  assert.equal(waitPhrase(600), "about 10 minutes");
  assert.equal(waitPhrase(5), "about a minute");
  assert.equal(waitPhrase(60), "about a minute");
  assert.doesNotMatch(waitPhrase(664), /\d+s\b/);
});

test("credit-pass value line is derived from settings (no hard-coded amounts)", async () => {
  await resetDb();
  const s0 = await getSettings();
  assert.equal(creditValueLine(s0.familyPassPriceJmd, 0), null);
  await prisma.settings.update({ where: { id: 1 }, data: { familyPassPriceJmd: 9000, familyPassCredits: 9000, dayPassPriceJmd: 12000, dayPassCredits: 10000 } });
  const s = await getSettings();
  assert.equal(creditValueLine(s.familyPassPriceJmd, s.familyPassCredits), "Your full J$9,000 comes back as credits to spend at Marhaba & Club Inn");
  assert.equal(creditValueLine(s.dayPassPriceJmd, s.dayPassCredits), "J$10,000 of your J$12,000 comes back as credits to spend at Marhaba & Club Inn");
  await prisma.settings.update({ where: { id: 1 }, data: { familyPassPriceJmd: 9500, familyPassCredits: 9500 } });
  const s2 = await getSettings();
  assert.match(creditValueLine(s2.familyPassPriceJmd, s2.familyPassCredits)!, /J\$9,500/);
});
