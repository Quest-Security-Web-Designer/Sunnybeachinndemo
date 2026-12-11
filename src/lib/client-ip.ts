/**
 * Client IP for rate-limit keys.
 *  - Prefer headers the platform sets itself (Vercel: x-vercel-forwarded-for / x-real-ip).
 *  - Otherwise use the RIGHT-most X-Forwarded-For hop (the one appended by our own proxy); the left-most
 *    entry is whatever the client sent and is trivially spoofable.
 *  - IPv6 addresses are reduced to their /64 so one host can't rotate through 2^64 rate-limit buckets.
 */
export function ipFromHeaders(h: Pick<Headers, "get">): string {
  const pick = (v: string | null, rightmost = false) => {
    if (!v) return null;
    const parts = v.split(",").map((s) => s.trim()).filter(Boolean);
    return (rightmost ? parts[parts.length - 1] : parts[0]) ?? null;
  };
  const ip = pick(h.get("x-vercel-forwarded-for")) ?? pick(h.get("x-real-ip")) ?? pick(h.get("x-forwarded-for"), true) ?? "unknown";
  return normalizeIp(ip);
}

export function normalizeIp(ip: string): string {
  let s = ip.trim().toLowerCase().slice(0, 100);
  if (s.startsWith("[")) s = s.slice(1, s.indexOf("]") > 0 ? s.indexOf("]") : undefined);
  if (s.startsWith("::ffff:") && s.includes(".")) return s.slice(7);
  if (!s.includes(":")) return s;
  // Expand the IPv6 address and keep the first four groups (/64).
  const [head, tail] = s.split("::") as [string, string | undefined];
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((g) => (g || "0").replace(/^0+(?=.)/, "")).join(":") + "::/64";
}
