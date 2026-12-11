/**
 * Client-safe parsing of scanned codes (no secrets here).
 *  - Booking QR:  <APP_URL>/q/SBI1.<token>.<sig>   (or the bare "SBI1.<token>.<sig>")
 *  - Wristband:   SBW1.<id>.<sig>
 * token = 128-bit random (22 chars base64url). sig = truncated HMAC-SHA256, verified server-side only.
 */
export type ScanShape =
  | { kind: "qr"; payload: string; token: string; sig: string }
  | { kind: "wristband"; payload: string; id: string; sig: string }
  | { kind: "unknown"; payload: string };

const B64URL = /^[A-Za-z0-9_-]+$/;

export function parseScanShape(raw: string): ScanShape {
  let s = (raw ?? "").trim();
  if (s.length > 512) return { kind: "unknown", payload: s.slice(0, 32) };
  // Accept a full URL with /q/<payload>
  const m = s.match(/\/q\/([A-Za-z0-9_.-]+)\/?(?:[?#].*)?$/);
  if (m) s = m[1];
  const parts = s.split(".");
  if (parts.length === 3 && parts.every((p) => B64URL.test(p))) {
    const [ver, a, b] = parts;
    if (ver === "SBI1" && a.length === 22 && b.length === 22) return { kind: "qr", payload: s, token: a, sig: b };
    if (ver === "SBW1" && a.length === 16 && b.length === 16) return { kind: "wristband", payload: s, id: a, sig: b };
  }
  return { kind: "unknown", payload: s.slice(0, 32) };
}

/**
 * Lookup key used by the offline gate manifest: sha256 hex of the FULL signed code ("SBI1.<token>.<sig>" or
 * "SBW1.<id>.<sig>"), so a code with a valid token but a forged signature doesn't match offline.
 */
export function offlineKeySource(shape: ScanShape): string | null {
  if (shape.kind === "qr") return shape.payload;
  if (shape.kind === "wristband") return shape.payload;
  return null;
}

/** Browser/Node sha256 hex via WebCrypto. */
export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
