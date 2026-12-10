/**
 * Test-only preload (see tests/run.mjs). src/lib/sales.ts imports HttpError from src/lib/auth.ts, which
 * also imports next/navigation. Under the "react-server" condition (needed so `import "server-only"`
 * resolves) next/navigation crashes outside Next.js, so tests get a minimal stand-in. No lib code that
 * the tests call uses redirect()/notFound().
 */
const Module = require("node:module");
const path = require("node:path");
const stub = path.join(__dirname, "stubs", "next-navigation.cjs");
const orig = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "next/navigation") return stub;
  return orig.call(this, request, ...rest);
};
