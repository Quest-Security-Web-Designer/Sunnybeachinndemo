import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isExpiredUnpaid, refundDueJmd } from "@/lib/bookings";
import { getSettings } from "@/lib/settings";
import { getBalance } from "@/lib/ledger";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES } from "@/lib/passes";
import { ADMIN_ROLES } from "@/lib/roles";
import { dbToDate, formatJmDate, formatJmDateTime } from "@/lib/time";
import { DL, METHOD_LABELS, PageHead, Panel, StatusPill, Table } from "@/components/admin/manage/ui";
import { BookingActions } from "@/components/admin/manage/BookingActions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Booking · Admin" };

export default async function BookingDetail({ params }: { params: Promise<{ id: string }> }) {
  await requirePageUser(ADMIN_ROLES);
  const { id } = await params;
  const b = await prisma.booking.findUnique({
    where: { id },
    include: {
      payments: { orderBy: { createdAt: "asc" } },
      account: { include: { _count: { select: { wristbands: true } } } },
      emails: { orderBy: { createdAt: "desc" }, select: { id: true, to: true, subject: true, status: true, createdAt: true, error: true } },
    },
  });
  if (!b) notFound();
  const [createdBy, balance, activity] = await Promise.all([
    b.createdById ? prisma.user.findUnique({ where: { id: b.createdById }, select: { name: true } }) : null,
    b.account ? getBalance(b.account.id) : Promise.resolve(null),
    prisma.activityLog.findMany({ where: { bookingId: b.id }, orderBy: { createdAt: "desc" }, take: 30, include: { staff: { select: { name: true } } } }),
  ]);
  const noEmail = b.email.endsWith("@noemail.local");
  const refundDue = refundDueJmd(b.payments);

  return (
    <div>
      <p className="mb-2 text-sm font-bold">
        <Link href="/admin/bookings" className="underline">
          ← All bookings
        </Link>
      </p>
      <PageHead kicker={`Booking · ${PASS_NAMES[b.passType]}`} title={`${b.ref}`}>
        <StatusPill status={isExpiredUnpaid(b, (await getSettings()).holdMinutes) ? "expired_unpaid" : b.status} />
        <StatusPill status={b.source} />
        {refundDue > 0 && <StatusPill status="refund_due" label={`Refund due ${formatJmd(refundDue)}`} />}
      </PageHead>

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <Panel title={b.customerName}>
          <DL
            rows={[
              ["Visit date", formatJmDate(dbToDate(b.visitDate))],
              ["Pass", PASS_NAMES[b.passType]],
              ["People", b.passType === "BEACH" ? `${b.headcount} (${b.adults} aged 12+, ${b.children} under 12)` : String(b.headcount)],
              ["Amount", formatJmd(b.amountJmd)],
              ["Credits", b.creditsJmd ? formatJmd(b.creditsJmd).replace("J$", "") + " credits" : "None (entry only)"],
              ["Email", noEmail ? "— (no email given)" : b.email],
              ["Phone", b.phone === "0000000" ? "—" : b.phone],
              ["Source", b.source === "online" ? "Online checkout" : b.source === "comp" ? "Comp (manual)" : "Paid offline (manual)"],
              ["Created", `${formatJmDateTime(b.createdAt)}${createdBy ? ` by ${createdBy.name}` : ""}`],
              ["Paid", b.paidAt ? formatJmDateTime(b.paidAt) : "—"],
              ["Notes", b.notes ? <span className="whitespace-pre-line">{b.notes}</span> : "—"],
            ]}
          />
        </Panel>

        <div className="flex flex-col gap-5">
          <Panel title="Guest account" tone="sun">
            {b.account ? (
              <div className="flex flex-col gap-3">
                <DL
                  rows={[
                    ["Status", <StatusPill key="s" status={b.account.status} />],
                    ["Balance", <span key="b" className="font-display text-3xl">{formatJmd(balance ?? 0)}</span>],
                    ["Wristbands", String(b.account._count.wristbands)],
                    ["Checked in", b.account.checkedInAt ? formatJmDateTime(b.account.checkedInAt) : "—"],
                  ]}
                />
                <Link href={`/admin/accounts/${b.account.id}`} className="poster-btn bg-ink text-sun">
                  Open account, ledger & QR →
                </Link>
              </div>
            ) : (
              <p className="font-semibold">No account yet. An account and QR are created when the booking is confirmed.</p>
            )}
          </Panel>
          <Panel title="Actions">
            <BookingActions bookingId={b.id} ref_={b.ref} canResend={b.status === "confirmed" && !!b.account && !noEmail} canCancel={b.status !== "cancelled"} checkedIn={b.account?.status === "checked_in"} />
          </Panel>
        </div>
      </div>

      <h2 className="mb-2 mt-8 font-display text-3xl">Payments</h2>
      <Table head={["Time", "Kind", "Method", "Provider", "Reference", "Amount", "Status"]} empty={b.payments.length === 0}>
        {b.payments.map((p) => (
          <tr key={p.id}>
            <td className="whitespace-nowrap">{formatJmDateTime(p.createdAt)}</td>
            <td>{p.kind}</td>
            <td className="font-bold">{METHOD_LABELS[p.method] ?? p.method}</td>
            <td>{p.provider}</td>
            <td className="font-mono text-xs">{p.providerRef ?? "—"}</td>
            <td className="font-bold">{formatJmd(p.amountJmd)}</td>
            <td>
              <StatusPill status={p.status} />
              {refundDueJmd([p]) > 0 && (
                <div className="mt-1">
                  <StatusPill status="refund_due" label="Refund due" />
                </div>
              )}
            </td>
          </tr>
        ))}
      </Table>

      <h2 className="mb-2 mt-8 font-display text-3xl">Emails</h2>
      <Table head={["Time", "To", "Subject", "Status"]} empty={b.emails.length === 0}>
        {b.emails.map((e) => (
          <tr key={e.id}>
            <td className="whitespace-nowrap">{formatJmDateTime(e.createdAt)}</td>
            <td>{e.to}</td>
            <td>{e.subject}</td>
            <td>
              <StatusPill status={e.status} label={e.status === "logged" ? "In outbox" : undefined} />
              {e.error && <div className="text-xs text-coral">{e.error}</div>}
            </td>
          </tr>
        ))}
      </Table>
      <p className="mt-2 text-xs font-semibold text-ink/70">
        Without a RESEND_API_KEY emails are stored in the outbox. See{" "}
        <Link href="/admin/emails" className="underline">
          Admin › Emails
        </Link>
        .
      </p>

      <h2 className="mb-2 mt-8 font-display text-3xl">History</h2>
      <Table head={["Time", "Action", "Staff", "Details"]} empty={activity.length === 0}>
        {activity.map((a) => (
          <tr key={a.id}>
            <td className="whitespace-nowrap">{formatJmDateTime(a.createdAt)}</td>
            <td className="font-bold">{a.action.replace(/_/g, " ")}</td>
            <td>{a.staff?.name ?? "System / online"}</td>
            <td className="text-xs">
              {a.amountJmd != null && <span className="font-bold">{formatJmd(a.amountJmd)} </span>}
              {a.details && typeof a.details === "object" && "reason" in (a.details as object) ? String((a.details as { reason?: unknown }).reason) : ""}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
