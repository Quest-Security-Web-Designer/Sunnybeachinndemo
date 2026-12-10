import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES } from "@/lib/passes";
import { ADMIN_ROLES } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { creditExpiryInstant, dbToDate, formatHhmm, formatJmDate, formatJmDateTime } from "@/lib/time";
import { qrUrl } from "@/lib/tokens";
import { DL, METHOD_LABELS, PageHead, Panel, StatusPill, Table } from "@/components/admin/manage/ui";
import { QrImage } from "@/components/admin/manage/Qr";
import { AdjustCreditsForm, DeactivateBandButton, RefundOrderButton } from "@/components/admin/manage/AccountActions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Guest account · Admin" };

const LEDGER_LABELS: Record<string, string> = { purchase: "Purchase", top_up: "Top-up", charge: "Charge", expiry: "Expiry", adjustment: "Adjustment" };
const LEDGER_TONE: Record<string, string> = { purchase: "bg-turquoise", top_up: "bg-sun", charge: "bg-white", expiry: "bg-ink text-white", adjustment: "bg-coral text-white" };

export default async function AccountDetail({ params }: { params: Promise<{ id: string }> }) {
  await requirePageUser(ADMIN_ROLES);
  const { id } = await params;
  const a = await prisma.account.findUnique({
    where: { id },
    include: {
      booking: true,
      wristbands: { orderBy: [{ active: "desc" }, { linkedAt: "asc" }] },
      ledgerEntries: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { staff: { select: { name: true } }, outlet: { select: { name: true } } } },
      orders: { orderBy: { createdAt: "desc" }, include: { items: true, outlet: { select: { name: true } }, staff: { select: { name: true } }, payments: { select: { provider: true, providerRef: true, status: true } } } },
    },
  });
  if (!a) notFound();
  const settings = await getSettings();
  const visit = dbToDate(a.visitDate);
  const checkedInBy = a.checkedInById ? await prisma.user.findUnique({ where: { id: a.checkedInById }, select: { name: true } }) : null;
  const deactivators = await prisma.user.findMany({ where: { id: { in: a.wristbands.map((w) => w.deactivatedById ?? w.linkedById ?? "").filter(Boolean) } }, select: { id: true, name: true } });
  const userName = new Map(deactivators.map((u) => [u.id, u.name]));

  let running = 0;
  const ledger = a.ledgerEntries.map((e) => {
    running += e.amount;
    return { ...e, running };
  });
  const balance = running;
  const expiresAt = creditExpiryInstant(visit, settings.creditExpiryTime);
  const expired = Date.now() >= expiresAt.getTime();
  const b = a.booking;

  return (
    <div>
      <p className="mb-2 flex gap-4 text-sm font-bold">
        <Link href={`/admin/accounts?date=${visit}`} className="underline">
          ← Accounts for {formatJmDate(visit, { day: "numeric", month: "short" })}
        </Link>
        <Link href={`/admin/bookings/${b.id}`} className="underline">
          Booking {b.ref} →
        </Link>
      </p>
      <PageHead kicker={`${PASS_NAMES[b.passType]} · ${b.ref}`} title={b.customerName}>
        <StatusPill status={a.status} />
        {b.status !== "confirmed" && <StatusPill status={b.status} />}
      </PageHead>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="poster-card sunburst-dark flex flex-col justify-between bg-sun p-5">
          <p className="text-xs font-extrabold uppercase tracking-[0.25em]">Current balance (from the ledger)</p>
          <p className="font-display text-7xl leading-none">{formatJmd(balance)}</p>
          <p className="mt-2 text-sm font-bold">
            {balance.toLocaleString("en-JM")} credits · {expired ? "credits for this date have expired" : `expire ${formatHhmm(settings.creditExpiryTime)} on ${formatJmDate(visit, { day: "numeric", month: "short" })}`}
          </p>
        </div>
        <Panel title="Booking">
          <DL
            rows={[
              ["Visit", formatJmDate(visit)],
              ["Pass", PASS_NAMES[b.passType]],
              ["People", b.passType === "BEACH" ? `${b.headcount} (${b.adults} 12+, ${b.children} <12)` : String(b.headcount)],
              ["Paid", `${formatJmd(b.amountJmd)} · ${b.source.replace("_", " ")}`],
              ["Contact", `${b.email.endsWith("@noemail.local") ? "no email" : b.email} · ${b.phone === "0000000" ? "no phone" : b.phone}`],
              ["Checked in", a.checkedInAt ? `${formatJmDateTime(a.checkedInAt)}${checkedInBy ? ` by ${checkedInBy.name}` : ""}` : "Not yet"],
            ]}
          />
        </Panel>
        <Panel title="Adjust credits">
          <AdjustCreditsForm accountId={a.id} balance={balance} />
        </Panel>
      </div>

      <h2 className="mb-2 mt-8 font-display text-3xl">Ledger</h2>
      <p className="mb-2 text-xs font-semibold text-ink/70">Append-only. Corrections are new adjustment entries; nothing is ever edited or deleted.</p>
      <Table head={["Time", "Type", "Amount", "Running balance", "Outlet", "Staff", "Note"]} empty={ledger.length === 0}>
        {ledger.map((e) => (
          <tr key={e.id}>
            <td className="whitespace-nowrap">{formatJmDateTime(e.createdAt)}</td>
            <td>
              <span className={`border-2 border-ink px-2 py-0.5 text-xs font-extrabold uppercase ${LEDGER_TONE[e.type]}`}>{LEDGER_LABELS[e.type]}</span>
            </td>
            <td className={`whitespace-nowrap font-display text-xl ${e.amount < 0 ? "text-chili" : "text-teal"}`}>
              {e.amount > 0 ? "+" : "−"}
              {formatJmd(Math.abs(e.amount))}
            </td>
            <td className="whitespace-nowrap font-bold">{formatJmd(e.running)}</td>
            <td>{e.outlet?.name ?? "—"}</td>
            <td>{e.staff?.name ?? (e.type === "expiry" ? "Scheduled job" : e.type === "purchase" ? "Online" : "—")}</td>
            <td className="text-xs">{e.note ?? ""}</td>
          </tr>
        ))}
      </Table>

      <h2 className="mb-2 mt-8 font-display text-3xl">Orders</h2>
      <Table head={["Time", "Outlet", "Items", "Total", "Paid by", "Staff", "Status", ""]} empty={a.orders.length === 0}>
        {a.orders.map((o) => (
          <tr key={o.id}>
            <td className="whitespace-nowrap">{formatJmDateTime(o.createdAt)}</td>
            <td>{o.outlet.name}</td>
            <td className="text-xs">
              {o.items.map((i) => (
                <div key={i.id}>
                  {i.qty} × {i.name} <span className="text-ink/60">@ {formatJmd(i.unitPriceJmd)}</span>
                </div>
              ))}
            </td>
            <td className="whitespace-nowrap font-bold">{formatJmd(o.totalJmd)}</td>
            <td className="text-xs">
              <div className="font-bold">{METHOD_LABELS[o.method] ?? o.method}</div>
              {o.payments[0]?.providerRef && <div className="text-ink/60">{o.payments[0].providerRef}</div>}
            </td>
            <td>{o.staff.name}</td>
            <td>
              <StatusPill status={o.status} />
            </td>
            <td>{o.status !== "refunded" && <RefundOrderButton orderId={o.id} total={o.totalJmd} method={o.method} />}</td>
          </tr>
        ))}
      </Table>

      <div className="mt-8 grid gap-5 lg:grid-cols-[1fr_2fr]">
        <Panel title="Booking QR">
          <div className="flex flex-col items-center gap-2 text-center">
            <QrImage value={qrUrl(a.token)} size={220} alt={`Booking QR code for ${b.customerName}`} />
            <p className="text-xs font-semibold text-ink/70">Scan with the gate or POS tablet. The QR holds only a random signed token, never personal data.</p>
          </div>
        </Panel>
        <Panel title={`Wristbands (${a.wristbands.filter((w) => w.active).length} active)`}>
          {a.wristbands.length === 0 ? (
            <p className="font-semibold">No wristbands linked. Link bands at the gate during check-in.</p>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {a.wristbands.map((w) => (
                <li key={w.id} className={`flex gap-3 border-[3px] border-ink p-3 ${w.active ? "bg-white" : "bg-sand opacity-70"}`}>
                  <QrImage value={w.code} size={110} alt={`Wristband ${w.label ?? ""} code`} />
                  <div className="flex min-w-0 flex-col gap-1 text-sm">
                    <p className="font-display text-2xl">{w.label ?? "Wristband"}</p>
                    <p className="font-mono text-xs">…{w.code.slice(5, 13)}</p>
                    {w.linkedAt && (
                      <p className="text-xs">
                        Linked {formatJmDateTime(w.linkedAt)}
                        {w.linkedById && userName.get(w.linkedById) ? ` by ${userName.get(w.linkedById)}` : ""}
                      </p>
                    )}
                    {w.active ? (
                      <DeactivateBandButton wristbandId={w.id} label={w.label ?? "this wristband"} />
                    ) : (
                      <p>
                        <StatusPill status="deactivated" />
                        <span className="ml-1 text-xs">{w.deactivatedAt ? formatJmDateTime(w.deactivatedAt) : ""}</span>
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
