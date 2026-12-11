import { z } from "zod";
import { deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { checkInAccount } from "@/lib/gate";
import { GATE_ROLES } from "@/lib/roles";
import { formatJmTime } from "@/lib/time";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
  events: z
    .array(
      z.object({
        clientEventId: z.uuid(),
        accountId: z.string().min(1).max(64),
        /** The staff member who admitted the guest offline. Only they can sync it. */
        staffId: z.string().max(64).optional(),
        at: z.iso.datetime({ offset: true }),
      }),
    )
    .min(1)
    .max(500, "Too many queued check-ins in one sync (max 500)."),
});

type SyncResult = {
  clientEventId: string;
  accountId: string;
  result: "ok" | "already_checked_in" | "wrong_date" | "not_confirmed" | "duplicate_event" | "not_found" | "other_staff" | "error";
  name?: string;
  checkedInAt?: string | null;
  message: string;
};

/**
 * Replay check-ins queued on a gate tablet while it was offline. Idempotent per clientEventId
 * (lib/gate.ts stores it as the activity idempotency key), so a retried sync never double checks-in.
 */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const staff = await requireUser(GATE_ROLES);
  const { events } = await parseJson(req, Body);
  const dev = await deviceId();
  const accounts = await prisma.account.findMany({
    where: { id: { in: [...new Set(events.map((e) => e.accountId))] } },
    select: { id: true, booking: { select: { customerName: true } } },
  });
  const names = new Map(accounts.map((a) => [a.id, a.booking.customerName]));
  const seen = new Set<string>();
  const results: SyncResult[] = [];

  for (const ev of events) {
    const base = { clientEventId: ev.clientEventId, accountId: ev.accountId, name: names.get(ev.accountId) };
    if (seen.has(ev.clientEventId)) {
      results.push({ ...base, result: "duplicate_event", message: "Duplicate event in this sync." });
      continue;
    }
    seen.add(ev.clientEventId);
    // Check-ins are recorded against the signed-in user, so only the person who queued an event may sync it.
    if (ev.staffId !== staff.id) {
      results.push({ ...base, result: "other_staff", message: "Queued by another staff member. That person must sign in on this tablet to sync it." });
      continue;
    }
    if (!names.has(ev.accountId)) {
      results.push({ ...base, result: "not_found", message: "Guest account not found." });
      continue;
    }
    try {
      const r = await checkInAccount({ accountId: ev.accountId, staff, deviceId: dev, at: new Date(ev.at), offline: true, clientEventId: ev.clientEventId });
      if (r.ok) results.push({ ...base, result: "ok", checkedInAt: r.checkedInAt.toISOString(), message: `Checked in at ${formatJmTime(r.checkedInAt)}.` });
      else
        results.push({
          ...base,
          result: r.reason,
          checkedInAt: r.checkedInAt?.toISOString() ?? null,
          message:
            r.reason === "already_checked_in"
              ? `Already checked in${r.checkedInAt ? ` at ${formatJmTime(r.checkedInAt)}` : ""} (another tablet or online).`
              : r.reason === "wrong_date"
                ? "Not valid today: the offline check-in was not on the visit date."
                : r.reason === "not_confirmed"
                  ? "Booking is cancelled or unpaid."
                  : "Already synced earlier (no double check-in).",
        });
    } catch (e) {
      console.error("gate sync event failed", e);
      results.push({ ...base, result: "error", message: "Could not record this check-in. It will retry." });
    }
  }
  return Response.json({ results });
});
