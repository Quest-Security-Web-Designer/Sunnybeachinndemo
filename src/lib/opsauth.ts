/**
 * Staff/admin protection: HTTP Basic auth with one shared password (env OPS_PASSWORD, any username).
 * Used by the middleware (pages) and by every staff/admin server action. With no password configured,
 * staff/admin are locked, unless ALLOW_SIMULATOR=1 (local testing).
 */
export const OPS_REALM = 'Basic realm="Sunny Beach Inn staff", charset="UTF-8"';

function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export function opsAuthorized(authorization: string | null | undefined): boolean {
  if (process.env.ALLOW_SIMULATOR === "1") return true;
  const pw = process.env.OPS_PASSWORD?.trim();
  if (!pw || !authorization?.startsWith("Basic ")) return false;
  let decoded = "";
  try { decoded = atob(authorization.slice(6).trim()); } catch { return false; }
  const i = decoded.indexOf(":");
  return i >= 0 && sameText(decoded.slice(i + 1), pw);
}
