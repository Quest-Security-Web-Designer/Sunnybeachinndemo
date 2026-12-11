import { test } from "node:test";
import assert from "node:assert/strict";
import { newAccountToken, newWristbandCode, qrPayload, qrUrl, sha256Hex, verifyScan } from "../src/lib/tokens";
import { offlineKeySource, parseScanShape } from "../src/lib/tokens-shared";

/** Flip one character of the signature segment (keeps the shape valid). */
function forgeSig(payload: string): string {
  const parts = payload.split(".");
  const sig = parts[2];
  const c = sig[0] === "A" ? "B" : "A";
  parts[2] = c + sig.slice(1);
  return parts.join(".");
}

test("booking QR: 128-bit opaque token, valid HMAC verifies", () => {
  const { token, tokenHash } = newAccountToken();
  assert.equal(Buffer.from(token, "base64url").length, 16, "token is 128 bits");
  assert.equal(tokenHash, sha256Hex(token));
  const payload = qrPayload(token);
  assert.match(payload, /^SBI1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/);
  const v = verifyScan(payload);
  assert.equal(v.ok, true);
  assert.ok(v.ok && v.kind === "qr" && v.token === token);
});

test("booking QR: URL form (what the phone camera sees) verifies too", () => {
  const { token } = newAccountToken();
  const url = qrUrl(token);
  assert.match(url, /\/q\/SBI1\./);
  for (const raw of [url, url + "/", url + "?utm=x", `https://some.other.host/q/${qrPayload(token)}`, `  ${qrPayload(token)}\n`]) {
    const v = verifyScan(raw);
    assert.ok(v.ok && v.kind === "qr" && v.token === token, `should verify: ${raw}`);
  }
});

test("booking QR: forged signature is rejected", () => {
  const { token } = newAccountToken();
  const v = verifyScan(forgeSig(qrPayload(token)));
  assert.deepEqual([v.ok, !v.ok && v.result], [false, "bad_signature"]);
  // Signature from a different token does not transfer.
  const other = newAccountToken().token;
  const swapped = `SBI1.${other}.${qrPayload(token).split(".")[2]}`;
  const v2 = verifyScan(swapped);
  assert.equal(!v2.ok && v2.result, "bad_signature");
});

test("wrong formats are rejected as bad_format", () => {
  const { token } = newAccountToken();
  const good = qrPayload(token);
  const bad = [
    "",
    "hello",
    "SBI2." + good.slice(5), // unknown version
    good + ".extra",
    good.slice(0, -1), // short signature
    good.replace(".", ":"),
    "SBI1." + token + "." + "!".repeat(22),
    "x".repeat(600),
    "https://example.com/not-a-code",
  ];
  for (const raw of bad) {
    const v = verifyScan(raw);
    assert.equal(v.ok, false, raw);
    assert.equal(!v.ok && v.result, "bad_format", raw);
  }
});

test("wristband codes: valid verifies, forged rejected, cannot be used as a QR signature", () => {
  const { code, codeHash } = newWristbandCode();
  assert.match(code, /^SBW1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{16}$/);
  assert.equal(codeHash, sha256Hex(code));
  const v = verifyScan(code);
  assert.ok(v.ok && v.kind === "wristband" && v.code === code);
  const f = verifyScan(forgeSig(code));
  assert.equal(!f.ok && f.result, "bad_signature");
  // Domain separation: the HMAC of a wristband id is not a valid booking QR signature and vice versa.
  const [, id] = code.split(".");
  assert.equal(parseScanShape(`SBI1.${id}.${code.split(".")[2]}`).kind, "unknown");
});

test("offline manifest key source matches the server-side hashes", async () => {
  const { token } = newAccountToken();
  const { code, codeHash } = newWristbandCode();
  const { sha256Hex: browserSha } = await import("../src/lib/tokens-shared");
  // QR entries are keyed on the full signed payload, so a forged signature never matches offline.
  assert.equal(await browserSha(offlineKeySource(parseScanShape(qrUrl(token)))!), sha256Hex(qrPayload(token)));
  const forged = forgeSig(qrPayload(token));
  assert.notEqual(await browserSha(offlineKeySource(parseScanShape(forged))!), sha256Hex(qrPayload(token)));
  assert.equal(await browserSha(offlineKeySource(parseScanShape(code))!), codeHash);
  assert.equal(offlineKeySource(parseScanShape("junk")), null);
});
