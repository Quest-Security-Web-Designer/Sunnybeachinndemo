#!/usr/bin/env node
/**
 * Test runner: `npm test`.
 *
 * Runs the node:test suite against a SEPARATE Postgres database so the demo data is never touched.
 *   - TEST_DATABASE_URL if set, otherwise DATABASE_URL (from the environment or .env) with "_test"
 *     appended to the database name (e.g. .../sunnybeach -> .../sunnybeach_test).
 *   - Creates that database if it doesn't exist, applies migrations (prisma migrate deploy),
 *     then runs tests/*.test.ts one file at a time. Each test file wipes the test DB first.
 *
 * Extra args are passed to node --test, e.g. `npm test -- --test-name-pattern=capacity`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function fromDotEnv(name) {
  const file = join(root, ".env");
  if (!existsSync(file)) return undefined;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && m[1] === name) return m[2].replace(/^["']|["']$/g, "");
  }
  return undefined;
}

function testUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const base = process.env.DATABASE_URL || fromDotEnv("DATABASE_URL");
  if (!base) {
    console.error("Set TEST_DATABASE_URL (or DATABASE_URL in .env) to run the tests.");
    process.exit(1);
  }
  const u = new URL(base);
  const db = u.pathname.replace(/^\//, "");
  u.pathname = "/" + (db.endsWith("_test") ? db : `${db}_test`);
  return u.toString();
}

const url = testUrl();
const dbName = new URL(url).pathname.replace(/^\//, "");
if (!dbName.endsWith("_test")) {
  console.error(`Refusing to run tests against "${dbName}": the test database name must end with _test.`);
  process.exit(1);
}

const env = {
  ...process.env,
  DATABASE_URL: url,
  DATABASE_URL_UNPOOLED: url,
  // Never send real email from tests: an empty key makes email.ts write to the EmailLog outbox.
  RESEND_API_KEY: "",
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
  NODE_ENV: "test",
};

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: "inherit", ...opts });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// 1. Create the database if needed (connects to the server's "postgres" maintenance DB).
{
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const script = `
    const { PrismaClient } = require("@prisma/client");
    const p = new PrismaClient({ datasourceUrl: process.argv[1] });
    p.$executeRawUnsafe('CREATE DATABASE "${dbName.replace(/"/g, "")}"')
      .then(() => console.log("Created test database ${dbName}"))
      .catch((e) => { if (!/already exists|42P04/.test(String(e && e.message))) { console.error(e); process.exitCode = 1; } })
      .finally(() => p.$disconnect());`;
  run(process.execPath, ["-e", script, admin.toString()]);
}

// 2. Apply migrations (includes the append-only ledger trigger and CHECK constraints).
run(process.platform === "win32" ? "npx.cmd" : "npx", ["prisma", "migrate", "deploy"], { stdio: ["ignore", "ignore", "inherit"] });

// 3. Run the suite, one file at a time (files share the database).
const files = readdirSync(join(root, "tests"))
  .filter((f) => f.endsWith(".test.ts"))
  .sort()
  .map((f) => join("tests", f));
console.log(`Running ${files.length} test files against ${dbName}`);
run(process.platform === "win32" ? "npx.cmd" : "npx", ["tsx", "--conditions=react-server", "--require", "./tests/preload.cjs", "--test", "--test-concurrency=1", ...process.argv.slice(2), ...files]);
