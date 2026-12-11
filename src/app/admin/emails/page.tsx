import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { ADMIN_ROLES } from "@/lib/roles";
import { formatJmDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Emails · Admin" };

const STATUS_TONE: Record<string, string> = { sent: "bg-turquoise text-ink", logged: "bg-sun text-ink", failed: "bg-coral text-white" };
const STATUS_WORD: Record<string, string> = { sent: "sent", logged: "preview", failed: "failed" };
const STATUS_HELP: Record<string, string> = {
  sent: "Sent to the guest",
  logged: "Preview only – not sent",
  failed: "Sending failed",
};

export default async function EmailsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePageUser(ADMIN_ROLES);
  const sp = await searchParams;
  const rawId = Array.isArray(sp.id) ? sp.id[0] : sp.id;
  const rawQ = Array.isArray(sp.q) ? sp.q[0] : sp.q;
  const q = rawQ?.trim().slice(0, 100) || undefined;

  const rows = await prisma.emailLog.findMany({
    where: q ? { OR: [{ to: { contains: q, mode: "insensitive" } }, { subject: { contains: q, mode: "insensitive" } }, { booking: { ref: { contains: q.toUpperCase() } } }] } : {},
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, to: true, subject: true, status: true, createdAt: true, error: true, booking: { select: { id: true, ref: true } } },
  });
  const selectedId = rawId && /^[a-z0-9]{10,40}$/i.test(rawId) ? rawId : rows[0]?.id;
  const selected = selectedId ? await prisma.emailLog.findUnique({ where: { id: selectedId }, include: { booking: { select: { id: true, ref: true, customerName: true } } } }) : null;
  const counts = await prisma.emailLog.groupBy({ by: ["status"], _count: { _all: true } });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-coral">Booking confirmations · outbox</p>
          <h1 className="font-display text-5xl sm:text-6xl">Emails</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["sent", "logged", "failed"] as const).map((s) => (
            <span key={s} className={`border-[3px] border-ink px-3 py-1 font-display text-xl ${STATUS_TONE[s]}`}>
              {counts.find((c) => c.status === s)?._count._all ?? 0} {STATUS_WORD[s]}
            </span>
          ))}
        </div>
      </div>

      {!env.resendKey && (
        <div className="poster-card bg-sun px-4 py-3 text-sm font-bold">
          <p>
            Emails are in preview mode – <span className="underline">nothing is sent to guests yet</span>. Open one to see exactly what the guest would receive.
          </p>
          <details className="mt-1 text-xs font-semibold">
            <summary className="cursor-pointer font-extrabold uppercase tracking-wider">Technical</summary>
            <p className="mt-1">No RESEND_API_KEY is configured, so messages are stored here instead of being delivered.</p>
          </details>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)]">
        <section className="poster-card flex max-h-[60vh] min-w-0 flex-col bg-white lg:max-h-[80vh]">
          <form action="/admin/emails" method="get" className="flex gap-2 border-b-[3px] border-ink bg-ink p-2">
            <label className="sr-only" htmlFor="email-q">
              Search emails
            </label>
            <input id="email-q" name="q" defaultValue={q ?? ""} placeholder="Search email, subject, ref" className="min-w-0 flex-1 border-[3px] border-ink bg-white px-2 py-1.5 text-sm font-semibold" />
            <button className="border-[3px] border-sun bg-sun px-3 font-display text-lg">Find</button>
          </form>
          <ul className="flex-1 overflow-y-auto">
            {rows.length === 0 && <li className="p-4 font-display text-xl">No emails yet.</li>}
            {rows.map((r) => {
              const active = r.id === selected?.id;
              return (
                <li key={r.id} className="border-b-2 border-ink/15">
                  <Link href={`/admin/emails?id=${r.id}${q ? `&q=${encodeURIComponent(q)}` : ""}#preview`} aria-current={active ? "true" : undefined} className={`block px-3 py-2 ${active ? "bg-sun" : "hover:bg-sand"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-extrabold">{r.to}</span>
                      <span className={`shrink-0 border-2 border-ink px-1.5 text-[10px] font-extrabold uppercase ${STATUS_TONE[r.status] ?? "bg-white"}`}>{STATUS_WORD[r.status] ?? r.status}</span>
                    </div>
                    <div className="truncate text-sm">{r.subject}</div>
                    <div className="text-xs font-bold text-ink/60">
                      {formatJmDateTime(r.createdAt)}
                      {r.booking ? ` · ${r.booking.ref}` : ""}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        <section id="preview" className="poster-card flex min-h-[70vh] min-w-0 scroll-mt-4 flex-col bg-white">
          {selected ? (
            <>
              <div className="space-y-1 border-b-[3px] border-ink bg-ink px-4 py-3 text-sand">
                <p className="break-words font-display text-2xl text-sun">{selected.subject}</p>
                <p className="break-words text-sm">
                  <span className="font-extrabold uppercase">To:</span> {selected.to} · <span className="font-extrabold uppercase">When:</span> {formatJmDateTime(selected.createdAt)}
                </p>
                <p className="text-sm">
                  <span className={`mr-2 border-2 border-sand px-1.5 text-xs font-extrabold uppercase ${STATUS_TONE[selected.status] ?? ""}`}>{STATUS_WORD[selected.status] ?? selected.status}</span>
                  {STATUS_HELP[selected.status] ?? ""}
                  {selected.providerId ? ` · Ref ${selected.providerId}` : ""}
                  {selected.booking && (
                    <>
                      {" · "}
                      <Link href={`/admin/bookings/${selected.booking.id}`} className="font-extrabold text-turquoise underline">
                        {selected.booking.ref} · {selected.booking.customerName}
                      </Link>
                    </>
                  )}
                </p>
                {selected.error && <p className="text-sm font-bold text-coral">Error: {selected.error}</p>}
              </div>
              {/* Stored HTML is rendered ONLY inside a fully sandboxed iframe: no scripts, no same-origin access, no forms. */}
              <iframe title={`Email preview: ${selected.subject}`} srcDoc={selected.html} sandbox="" referrerPolicy="no-referrer" className="h-full min-h-[70vh] w-full flex-1 bg-white" />
            </>
          ) : (
            <p className="p-6 font-display text-3xl">Pick an email to preview it.</p>
          )}
        </section>
      </div>
    </div>
  );
}
