import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHmac, timingSafeEqual } from "crypto";

const COOKIE = "sbi_staff";
const secret = () => process.env.AUTH_SECRET || "dev-secret-change-me";
export type Role = "gate" | "service" | "admin";

function sign(v: string) {
  return createHmac("sha256", secret()).update(v).digest("base64url");
}

export function makeToken(role: Role) {
  const v = `${role}.${Date.now() + 12 * 3600_000}`;
  return `${v}.${sign(v)}`;
}

export async function currentRole(): Promise<Role | null> {
  const t = (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  const i = t.lastIndexOf(".");
  const v = t.slice(0, i);
  const s = Buffer.from(t.slice(i + 1));
  const want = Buffer.from(sign(v));
  if (s.length !== want.length || !timingSafeEqual(s, want)) return null;
  const [role, exp] = v.split(".");
  if (Number(exp) < Date.now()) return null;
  return role as Role;
}

export async function requireRole(...allowed: Role[]): Promise<Role> {
  const r = await currentRole();
  if (!r || (r !== "admin" && !allowed.includes(r))) redirect("/staff/login");
  return r;
}

export const STAFF_COOKIE = COOKIE;

export function checkPassword(role: string, pw: string): Role | null {
  const passwords: Record<Role, string> = {
    gate: process.env.GATE_PASSWORD || "gate2026",
    service: process.env.SERVICE_PASSWORD || "serve2026",
    admin: process.env.ADMIN_PASSWORD || "dibbs2026",
  };
  if (!(role in passwords)) return null;
  const a = Buffer.from(pw);
  const b = Buffer.from(passwords[role as Role]);
  return a.length === b.length && timingSafeEqual(a, b) ? (role as Role) : null;
}
