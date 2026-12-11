import { test } from "node:test";
import assert from "node:assert/strict";
import { ipFromHeaders, normalizeIp } from "../src/lib/client-ip";

test("client IP: platform headers win; the client-supplied left-most X-Forwarded-For entry is never used", () => {
  assert.equal(ipFromHeaders(new Headers({ "x-forwarded-for": "10.9.9.1, 198.51.100.7" })), "198.51.100.7");
  assert.equal(ipFromHeaders(new Headers({ "x-forwarded-for": "10.9.9.1", "x-real-ip": "198.51.100.8" })), "198.51.100.8");
  assert.equal(ipFromHeaders(new Headers({ "x-forwarded-for": "10.9.9.1", "x-vercel-forwarded-for": "198.51.100.9" })), "198.51.100.9");
  assert.equal(ipFromHeaders(new Headers()), "unknown");
});

test("client IP: IPv6 is reduced to its /64 so one host can't rotate rate-limit buckets", () => {
  assert.equal(normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(normalizeIp("2001:db8:1:2::1"), normalizeIp("2001:db8:1:2:ffff::9"));
  assert.equal(normalizeIp("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(normalizeIp("::ffff:203.0.113.5"), "203.0.113.5");
  assert.equal(normalizeIp("203.0.113.5"), "203.0.113.5");
});
