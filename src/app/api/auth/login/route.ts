import { z } from "zod";
import { prisma } from "@/lib/db";
import { HttpError, clientIp, startSession, verifyPassword } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

const Body = z.object({
  email: z.string().trim().toLowerCase().min(3, "Enter your email.").max(200),
  password: z.string().min(1, "Enter your password.").max(200),
});

const GENERIC = "Email or password is incorrect.";
// Constant-ish work when the user does not exist (bcrypt hash of a random string).
const DUMMY_HASH = "$2b$10$yelAR5LxIag6uwrJvdJvK.ZO5EzbalTkpl1nOyeElr621dJLCrNCe";

const WINDOW_SEC = 15 * 60;
const IP_FAIL_LIMIT = 100;
// Per-account failure cap, independent of the client IP (stops distributed guessing against one account).
const ACCT_FAIL_LIMIT = 20;

async function assertUnderFailLimit(key: string, limit: number) {
  const row = await prisma.rateLimit.findUnique({ where: { key } });
  if (row && row.count >= limit && row.windowStart.getTime() > Date.now() - WINDOW_SEC * 1000) {
    throw tooMany(Math.ceil((row.windowStart.getTime() + WINDOW_SEC * 1000 - Date.now()) / 1000));
  }
}

function tooMany(retryAfterSec: number) {
  const wait = Math.max(1, Math.ceil(retryAfterSec / 60));
  return new HttpError(429, `Too many sign-in attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`);
}

export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const { email, password } = await parseJson(req, Body);
  const ip = await clientIp();

  // 10 attempts per IP+email per 15 min. Every attempt counts (so parallel guessing is capped too);
  // a successful sign-in clears the counter.
  const pairKey = `login:${ip}:${email}`;
  const perPair = await rateLimit(pairKey, 10, WINDOW_SEC);
  if (!perPair.ok) throw tooMany(perPair.retryAfterSec);
  // Password spraying from one IP: only FAILED attempts count, so a resort full of tablets behind
  // one public IP can still sign in normally.
  await assertUnderFailLimit(`login-fail-ip:${ip}`, IP_FAIL_LIMIT);
  const acctKey = `login-fail-acct:${email}`;
  await assertUnderFailLimit(acctKey, ACCT_FAIL_LIMIT);

  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok || !user.active) {
    await rateLimit(`login-fail-ip:${ip}`, IP_FAIL_LIMIT, WINDOW_SEC);
    await rateLimit(acctKey, ACCT_FAIL_LIMIT, WINDOW_SEC);
    throw new HttpError(401, GENERIC);
  }

  await prisma.rateLimit.deleteMany({ where: { key: { in: [pairKey, acctKey] } } });
  await startSession(user.id);
  return Response.json({ ok: true, role: user.role });
});
