import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./env";
import { parseScanShape, type ScanShape } from "./tokens-shared";

export { parseScanShape };

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function mac(domain: string, value: string, bytes: number): string {
  return b64url(createHmac("sha256", env.qrSecret).update(`${domain}:${value}`).digest().subarray(0, bytes));
}

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function sha256Hex(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** New opaque 128-bit account token. */
export function newAccountToken(): { token: string; tokenHash: string } {
  const token = b64url(randomBytes(16)); // 22 chars
  return { token, tokenHash: sha256Hex(token) };
}

/** QR payload for an account token: "SBI1.<token>.<sig>" — no personal data, no balances. */
export function qrPayload(token: string): string {
  return `SBI1.${token}.${mac("qr", token, 16)}`;
}

/** What is actually encoded in the booking QR: a URL so a phone camera opens the status page. */
export function qrUrl(token: string): string {
  return `${env.appUrl}/q/${qrPayload(token)}`;
}

/** New pre-printed wristband code "SBW1.<id>.<sig>" (96-bit random id). */
export function newWristbandCode(): { code: string; codeHash: string } {
  const id = b64url(randomBytes(12)); // 16 chars
  const code = `SBW1.${id}.${mac("wb", id, 12)}`;
  return { code, codeHash: sha256Hex(code) };
}

export type VerifiedScan =
  | { ok: true; kind: "qr"; token: string; payload: string }
  | { ok: true; kind: "wristband"; code: string; payload: string }
  | { ok: false; kind: ScanShape["kind"]; result: "bad_format" | "bad_signature"; prefix: string };

/** Parse + verify the HMAC of anything a scanner read. Never trusts the client. */
export function verifyScan(raw: string): VerifiedScan {
  const shape = parseScanShape(raw);
  const prefix = shape.payload.slice(0, 10);
  if (shape.kind === "qr") {
    return safeEq(shape.sig, mac("qr", shape.token, 16))
      ? { ok: true, kind: "qr", token: shape.token, payload: shape.payload }
      : { ok: false, kind: "qr", result: "bad_signature", prefix };
  }
  if (shape.kind === "wristband") {
    return safeEq(shape.sig, mac("wb", shape.id, 12))
      ? { ok: true, kind: "wristband", code: shape.payload, payload: shape.payload }
      : { ok: false, kind: "wristband", result: "bad_signature", prefix };
  }
  return { ok: false, kind: "unknown", result: "bad_format", prefix };
}

/** Random human booking reference, e.g. SBI-7K3Q2P (no ambiguous chars). */
export function newBookingRef(): string {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = randomBytes(6);
  return "SBI-" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/** Secret key that unlocks the public confirmation page for a booking. */
export function newViewKey(): string {
  return b64url(randomBytes(18));
}

export function randomId(bytes = 12): string {
  return b64url(randomBytes(bytes));
}
