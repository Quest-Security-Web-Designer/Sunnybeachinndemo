import { test } from "node:test";
import assert from "node:assert/strict";
import { formatJmd, formatJmdSigned, plural } from "../src/lib/money";
import { greetName } from "../src/lib/greet";

test("negative money renders as −J$1,000, never J$-1,000", () => {
  assert.equal(formatJmd(-1000), "−J$1,000");
  assert.equal(formatJmd(1000), "J$1,000");
  assert.equal(formatJmd(0), "J$0");
  assert.equal(formatJmdSigned(500), "+J$500");
  assert.equal(formatJmdSigned(-1000), "−J$1,000");
  assert.doesNotMatch(formatJmd(-25), /J\$-/);
});

test("counts are pluralised properly", () => {
  assert.equal(plural(1, "order"), "1 order");
  assert.equal(plural(0, "order"), "0 orders");
  assert.equal(plural(1200, "order"), "1,200 orders");
  assert.equal(plural(1, "person", "people"), "1 person");
  assert.equal(plural(3, "person", "people"), "3 people");
});

test("staff greeting keeps role-style names whole", () => {
  assert.equal(greetName("Front Office Admin"), "Front Office Admin");
  assert.equal(greetName("Marhaba Manager"), "Marhaba Manager");
  assert.equal(greetName("Gate Team"), "Gate Team");
  assert.equal(greetName("Club Inn Bartender"), "Club Inn Bartender");
  assert.equal(greetName("Mrs Dibbs"), "Mrs Dibbs");
  assert.equal(greetName("Kemar Reid"), "Kemar");
});
