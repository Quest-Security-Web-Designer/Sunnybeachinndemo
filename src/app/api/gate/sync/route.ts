import { z } from "zod";
import { deviceId, requireUser } from "@/lib/auth";
import { assertSameOrigin, parseJson, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { checkInAccount, recordOfflineDoubleAdmit, vetOfflineTime } from "@/lib/gate";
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
        /** People let in by this offline check-in (older tablets omit it: the whole party). */
        count: z.number().int().min(1).max(100).optional(),
        /** issuedAt + server stamp of the offline list the tablet used for this admit (bounds how far back `at` can go). */
        manifestIssuedAt: z.iso.datetime({ offset: true }).optional(),
        manifestStamp: z.string().max(64).optional(),
      }),
    )
    .min(1)
    .max(500, "Too many queued check-ins in one sync (max 500)."),
});

type SyncResult = {
  clientEventId: string;
  accountId: string;
  result: "ok" | "already_checked_in" | "wrong_date" | "not_confirmed" | "duplicate_event" | "not_found" | "other_staff" | "bad_count" | "too_many" | "error";
  name?: string;
  ref?: string;
  checkedInAt?: string | null;
  /** People admitted on the pass so far (server truth after this event). */
  admittedTotal?: number;
  headcount?: number;
  /** People this tablet let in that the pass no longer covered: an offline double admit. */
  extra?: number;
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
    select: { id: true, booking: { select: { customerName: true, ref: true, headcount: true } } },
  });
  const names = new Map(accounts.map((a) => [a.id, a.booking.customerName]));
  const bookings = new Map(accounts.map((a) => [a.id, a.booking]));
  const seen = new Set<string>();
  const results: SyncResult[] = [];

  for (const ev of events) {
    const base = { clientEventId: ev.clientEventId, accountId: ev.accountId, name: names.get(ev.accountId), ref: bookings.get(ev.accountId)?.ref };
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
      // The tablet's clock is not trusted for backdating: see vetOfflineTime (flags it in Activity as LATE SYNC).
      const { at, audit } = vetOfflineTime(new Date(ev.at), { manifestIssuedAt: ev.manifestIssuedAt, manifestStamp: ev.manifestStamp });
      const r = await checkInAccount({ accountId: ev.accountId, staff, deviceId: dev, at, offline: true, clientEventId: ev.clientEventId, count: ev.count ?? null, audit });
      // People this tablet let in that the pass no longer covered (another tablet or an online check-in got there first).
      const extra = r.ok ? r.overflow : r.reason === "already_checked_in" ? (ev.count ?? r.headcount ?? 0) : 0;
      if (extra > 0) await recordOfflineDoubleAdmit({ accountId: ev.accountId, clientEventId: ev.clientEventId, extra, staff, deviceId: dev, at });
      const counts = { admittedTotal: r.admittedTotal, headcount: r.headcount, extra: extra || undefined };
      if (r.ok && !extra) results.push({ ...base, ...counts, result: "ok", checkedInAt: r.checkedInAt.toISOString(), message: `Checked in at ${formatJmTime(r.checkedInAt)}.` });
      else if (r.ok)
        results.push({
          ...base,
          ...counts,
          result: "already_checked_in",
          checkedInAt: r.checkedInAt.toISOString(),
          message: `DOUBLE ADMIT: only ${r.admitted} of the ${r.admitted + extra} let in were left on this pass. ${extra} extra ${extra === 1 ? "person" : "people"} got in.`,
        });
      else
        results.push({
          ...base,
          ...counts,
          result: r.reason,
          checkedInAt: r.checkedInAt?.toISOString() ?? null,
          message:
            r.reason === "already_checked_in"
              ? `DOUBLE ADMIT: everyone on this pass was already in${r.checkedInAt ? ` (checked in ${formatJmTime(r.checkedInAt)}, another tablet or online)` : ""}. ${extra} extra ${extra === 1 ? "person" : "people"} got in.`
              : r.reason === "wrong_date"
                ? "Not valid today: the offline check-in was not on the visit date."
                : r.reason === "not_confirmed"
                  ? "Booking is cancelled or unpaid."
                  : r.reason === "bad_count" || r.reason === "too_many"
                    ? "Invalid head count on this offline check-in."
                    : "Already synced earlier (no double check-in).",
        });
    } catch (e) {
      console.error("gate sync event failed", e);
      results.push({ ...base, result: "error", message: "Could not record this check-in. It will retry." });
    }
  }
  return Response.json({ results });
});
