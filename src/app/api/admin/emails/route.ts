import { requireUser } from "@/lib/auth";
import { route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { ADMIN_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

/** Email outbox (latest 200), without bodies. */
export const GET = route(async () => {
  await requireUser(ADMIN_ROLES);
  const rows = await prisma.emailLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, to: true, subject: true, status: true, error: true, providerId: true, createdAt: true, booking: { select: { id: true, ref: true } } },
  });
  return Response.json({ rows }, { headers: { "cache-control": "no-store" } });
});
