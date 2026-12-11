/** Edge-safe JWT helpers (used by middleware and server code). */
import { SignJWT, jwtVerify } from "jose";
import type { Role } from "@prisma/client";

export const SESSION_COOKIE = "sbi_session";
export const SESSION_HOURS = 14;

export type SessionClaims = { sub: string; role: Role; ver: number };
/** Verified claims: also the token id (revocable on sign-out) and its expiry. */
export type VerifiedClaims = SessionClaims & { jti: string; exp: number };

function key(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) {
    if (process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET must be set in production");
    return new TextEncoder().encode("dev-auth-secret-change-me-0123456789abcdef");
  }
  return new TextEncoder().encode(s);
}

export async function signSession(c: SessionClaims): Promise<string> {
  return new SignJWT({ role: c.role, ver: c.ver })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(c.sub)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .setIssuer("sunny-beach-inn")
    .setJti(crypto.randomUUID())
    .sign(key());
}

export async function verifySession(token: string | undefined | null): Promise<VerifiedClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { issuer: "sunny-beach-inn", algorithms: ["HS256"] });
    // Tokens without a jti (issued before sign-out revocation existed) can't be revoked: treat as signed out.
    if (typeof payload.sub !== "string" || typeof payload.jti !== "string" || typeof payload.exp !== "number") return null;
    return { sub: payload.sub, role: payload.role as Role, ver: Number(payload.ver ?? 0), jti: payload.jti, exp: payload.exp };
  } catch {
    return null;
  }
}
