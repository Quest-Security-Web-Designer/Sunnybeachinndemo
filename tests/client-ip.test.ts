import { test } from "node:test";
import assert from "node:assert/strict";
import { ipFromHeaders, normalizeIp } from "../src/lib/client-ip";

test("client IP on Vercel: platform headers win; the client-supplied left-most X-Forwarded-For entry is never used", () => {
  assert.equal(ipFromHeaders(new Headers({ "x-forwarded-for": "10.9.9.1, 198.51.100.7" }), true), "198.51.100.7");
  assert.equal(ipFromHeaders(new Headers({ "x-forwarded-for": "10.9.9.1", "x-real-ip": "198.51.100.8" }), true), "198.51.100.8");
  assert.equal(ipFromHeaders(new Headers({ "x-forwarded-for": "10.9.9.1", "x-vercel-forwarded-for": "198.51.100.9" }), true), "198.51.100.9");
  assert.equal(ipFromHeaders(new Headers(), true), "unknown");
});

test("client IP off Vercel (VERCEL unset): rotating x-real-ip / x-vercel-forwarded-for doesn't change the key", () => {
  const prev = process.env.VERCEL;
  delete process.env.VERCEL;
  try {
    const keys = new Set(
      ["1.1.1.1", "2.2.2.2", "3.3.3.3"].map((spoof) =>
        ipFromHeaders(new Headers({ "x-real-ip": spoof, "x-vercel-forwarded-for": spoof, "x-forwarded-for": `${spoof}, 198.51.100.20` })),
      ),
    );
    assert.deepEqual([...keys], ["198.51.100.20"]);
    assert.equal(ipFromHeaders(new Headers({ "x-real-ip": "9.9.9.9" })), "unknown");
  } finally {
    if (prev !== undefined) process.env.VERCEL = prev;
  }
});

test("client IP: IPv6 is reduced to its /64 so one host can't rotate rate-limit buckets", () => {
  assert.equal(normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(normalizeIp("2001:db8:1:2::1"), normalizeIp("2001:db8:1:2:ffff::9"));
  assert.equal(normalizeIp("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(normalizeIp("::ffff:203.0.113.5"), "203.0.113.5");
  assert.equal(normalizeIp("203.0.113.5"), "203.0.113.5");
});
