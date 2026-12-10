/** Only allow same-site relative redirect targets ("/staff/gate"), never "//evil" or "/\evil" or absolute URLs. */
export function safeNext(next: unknown, fallback = "/staff"): string {
  if (typeof next !== "string" || next.length > 300) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\\]/.test(next)) return fallback;
  if (next.startsWith("/staff/login") || next.startsWith("/api/")) return fallback;
  return next;
}
