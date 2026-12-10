import "server-only";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { prisma } from "./db";
import { SESSION_COOKIE, SESSION_HOURS, signSession, verifySession } from "./session";
import type { SessionUser } from "./roles";

export type { SessionUser };

export async function hashPassword(pw: string): Promise<string> {
  return bcrypt.hash(pw, 10);
}

export async function verifyPassword(pw: string, hash: string): Promise<boolean> {
  return bcrypt.compare(pw, hash);
}

/** Current staff user, re-validated against the DB on every request (deactivation / role changes apply immediately). */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const claims = await verifySession(jar.get(SESSION_COOKIE)?.value);
  if (!claims) return null;
  const u = await prisma.user.findUnique({ where: { id: claims.sub } });
  if (!u || !u.active || u.sessionVersion !== claims.ver) return null;
  return { id: u.id, email: u.email, name: u.name, role: u.role, outletId: u.outletId };
}

/** For server components/pages: redirect to login, or to /staff if the role is not allowed. */
export async function requirePageUser(roles?: Role[]): Promise<SessionUser> {
  const u = await getCurrentUser();
  if (!u) redirect("/staff/login");
  if (roles && !roles.includes(u.role)) redirect("/staff?denied=1");
  return u;
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** For route handlers and server actions: throws HttpError(401/403). */
export async function requireUser(roles?: Role[]): Promise<SessionUser> {
  const u = await getCurrentUser();
  if (!u) throw new HttpError(401, "Please sign in again.");
  if (roles && !roles.includes(u.role)) throw new HttpError(403, "You don't have access to that.");
  return u;
}

export async function startSession(userId: string): Promise<void> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const token = await signSession({ sub: u.id, role: u.role, ver: u.sessionVersion });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

/** Client IP (Vercel sets x-forwarded-for). */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "unknown").trim();
}

/** Tablet device id: generated in the browser, sent as x-device-id. Only used for logging. */
export async function deviceId(): Promise<string | null> {
  const h = await headers();
  const d = h.get("x-device-id");
  return d && /^[A-Za-z0-9_-]{6,64}$/.test(d) ? d : null;
}

/** Wrap a route handler: converts HttpError into JSON responses. */
export function jsonError(e: unknown): Response {
  if (e instanceof HttpError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
  console.error(e);
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}
