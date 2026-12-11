import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES } from "@/lib/passes";
import { boardData, expiryStatus, OUTLET_METHODS, PASS_PROVIDERS, TOPUP_METHODS } from "@/lib/reports";
import { REPORT_ROLES } from "@/lib/roles";
import { addDays, formatHhmm, formatJmDate, formatJmDateTime, formatJmTime, isDateString, jmDateString } from "@/lib/time";
import { BarRow, BigNum, Card, FatBar, Kicker, METHOD_STYLE, OUTLET_STYLE } from "@/components/admin/board/ui";
import { ExpiryButton } from "@/components/admin/board/ExpiryButton";

export const dynamic = "force-dynamic";
export const metadata = { title: "Board · Admin" };

const n = (x: number) => x.toLocaleString("en-JM");
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

export default async function BoardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser(REPORT_ROLES);
  const sp = await searchParams;
  const today = jmDateString();
  const raw = Array.isArray(sp.date) ? sp.date[0] : sp.date;
  const date = raw && isDateString(raw) ? raw : today;
  const isToday = date === today;
  const d = await boardData(user, date);
  const expiry = user.role === "super_admin" ? await expiryStatus() : null;
  const full = d.scope.full;
  const people = d.people;
  const dayWord = isToday ? "Today" : formatJmDate(date, { weekday: "short", day: "numeric", month: "short" });

  const outletTotal = d.outlets.reduce((s, o) => s + o.total.total, 0);
  const outletCount = d.outlets.reduce((s, o) => s + o.total.count, 0);
  const passTotal = PASS_PROVIDERS.reduce((s, p) => s + d.passes[p].total, 0);
  const passCount = PASS_PROVIDERS.reduce((s, p) => s + d.passes[p].count, 0);
  const outletMax = Math.max(1, ...d.outlets.map((o) => o.total.total));
  const methodKeys = full ? (["credits", "card", "lynk", "wipay", "cash"] as const) : (["credits", "card", "lynk", "cash"] as const);
  const methodMax = Math.max(1, ...methodKeys.map((m) => d.methodTotals[m]));
  const topMax = Math.max(1, ...TOPUP_METHODS.map((m) => d.topUps.byMethod[m].total));
  const dailyMax = Math.max(1, ...d.daily.map((x) => Math.max(x.spent, x.expired)));

  return (
    <div className="space-y-6">
      {/* ---------- Header + date picker */}
      <div className="poster-card sunburst-dark relative overflow-hidden bg-sun px-5 py-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Kicker className="text-chili">{full ? "Sunny Beach Inn · Marhaba · Club Inn" : `${d.outlets[0]?.name ?? "Your outlet"} · outlet report`}</Kicker>
            <h1 className="font-display text-6xl text-ink sm:text-7xl">{isToday ? "Today's board" : "The board"}</h1>
            <p className="mt-1 text-lg font-extrabold uppercase tracking-wide">{formatJmDate(date)}</p>
          </div>
          <form action="/admin" method="get" className="flex flex-wrap items-end gap-2 no-print">
            <Link href={`/admin?date=${addDays(date, -1)}`} className="poster-btn bg-white px-3 text-ink" aria-label="Previous day">
              ◀
            </Link>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-extrabold uppercase tracking-wider">View day</span>
              <input type="date" name="date" defaultValue={date} className="border-[3px] border-ink bg-white px-3 py-2 text-base font-bold" />
            </label>
            <button className="poster-btn bg-ink text-sun">Go</button>
            <Link href={`/admin?date=${addDays(date, 1)}`} className="poster-btn bg-white px-3 text-ink" aria-label="Next day">
              ▶
            </Link>
            {!isToday && (
              <Link href="/admin" className="poster-btn bg-coral text-white">
                Today
              </Link>
            )}
          </form>
        </div>
      </div>

      {/* ---------- People vs cap / check-ins / headline money */}
      {full && people && (
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="poster-card halftone-light relative overflow-hidden bg-coral p-5 text-white lg:col-span-6">
            <Kicker className="text-ink">{dayWord}&apos;s people vs the cap</Kicker>
            <div className="mt-2 flex items-end gap-3">
              <BigNum className="text-[7.5rem] text-white [text-shadow:5px_5px_0_#0a0a0a]">{n(people.booked)}</BigNum>
              <BigNum className="pb-3 text-6xl text-ink">/ {n(people.capacity)}</BigNum>
              {people.booked >= people.capacity && <span className="mb-4 -rotate-6 border-[3px] border-ink bg-sun px-3 py-1 font-display text-3xl text-ink">FULL</span>}
            </div>
            <div className="mt-3">
              <FatBar value={people.booked} max={people.capacity} fill="bg-sun" track="bg-white" height="h-10" label="People booked vs daily cap" />
            </div>
            <p className="mt-2 text-sm font-extrabold uppercase tracking-wider">
              {pct(people.booked, people.capacity)}% full · {n(Math.max(0, people.capacity - people.booked))} spots left · {n(people.bookings)} bookings
            </p>
            <div className="mt-4 grid grid-cols-3 gap-2 text-ink">
              {(["FAMILY", "DAY", "BEACH"] as const).map((p) => (
                <div key={p} className="border-[3px] border-ink bg-white px-3 py-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider">{PASS_NAMES[p]}</p>
                  <p className="font-display text-3xl leading-none">{n(people.byPass[p]?.people ?? 0)}</p>
                  <p className="text-[11px] font-bold uppercase text-ink/60">{n(people.byPass[p]?.bookings ?? 0)} bookings</p>
                </div>
              ))}
            </div>
          </section>

          <section className="poster-card bg-teal p-5 text-white lg:col-span-3">
            <Kicker className="text-sun">Checked in at the gate</Kicker>
            <BigNum className="mt-2 text-8xl text-white [text-shadow:4px_4px_0_#0a0a0a]">{n(people.checkedInPeople)}</BigNum>
            <p className="font-display text-3xl text-sun">{pct(people.checkedInPeople, people.booked)}% of booked</p>
            <div className="mt-3">
              <FatBar value={people.checkedInPeople} max={Math.max(1, people.booked)} fill="bg-turquoise" track="bg-ink" label="Checked in vs booked" />
            </div>
            <p className="mt-2 text-sm font-bold uppercase tracking-wide">
              {n(people.checkedInBookings)} of {n(people.bookings)} bookings · {n(Math.max(0, people.booked - people.checkedInPeople))} people still to arrive
            </p>
            <Link href={`/admin/bookings?date=${date}`} className="mt-3 inline-block text-sm font-extrabold uppercase underline">
              Guest list →
            </Link>
          </section>

          <section className="poster-card bg-ink p-5 text-sand lg:col-span-3">
            <Kicker className="text-turquoise">Taken {dayWord.toLowerCase() === "today" ? "today" : "that day"}</Kicker>
            <div className="mt-2 space-y-3">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-sun">Pass sales (online + offline)</p>
                <BigNum className="text-5xl text-white">{formatJmd(passTotal)}</BigNum>
                <p className="text-xs font-bold uppercase text-sand/70">{n(passCount)} payments</p>
              </div>
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-sun">Outlet sales</p>
                <BigNum className="text-5xl text-white">{formatJmd(outletTotal)}</BigNum>
                <p className="text-xs font-bold uppercase text-sand/70">{n(outletCount)} orders</p>
              </div>
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-sun">Top-ups</p>
                <BigNum className="text-5xl text-white">{formatJmd(d.topUps.total.total)}</BigNum>
                <p className="text-xs font-bold uppercase text-sand/70">{n(d.topUps.total.count)} top-ups</p>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ---------- Sales by outlet / by method */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card kicker={`${dayWord} · excludes refunds`} title={full ? "Sales by outlet" : "Your outlet's sales"}>
          <div className="mb-4 flex items-end justify-between gap-3">
            <div>
              <Kicker className="text-ink/60">Outlet total</Kicker>
              <BigNum className="text-6xl">{formatJmd(outletTotal)}</BigNum>
            </div>
            <p className="font-display text-3xl text-teal">{n(outletCount)} orders</p>
          </div>
          <div className="space-y-4">
            {d.outlets.map((o) => {
              const st = OUTLET_STYLE[o.slug] ?? { bar: "bg-teal", chip: "bg-ink text-white", label: o.name };
              return (
                <div key={o.id}>
                  <BarRow label={<span className={`inline-block border-2 border-ink px-1.5 py-0.5 ${st.chip}`}>{o.name}</span>} value={o.total.total} max={outletMax} fill={st.bar} right={formatJmd(o.total.total)} sub={`${n(o.total.count)} orders`} />
                  <div className="mt-1.5 flex flex-wrap gap-1.5 pl-0 sm:pl-[10.25rem]">
                    {OUTLET_METHODS.map((m) => (
                      <span key={m} className="inline-flex items-center gap-1 border-2 border-ink bg-white px-1.5 py-0.5 text-[11px] font-extrabold uppercase">
                        <span className={`inline-block h-2.5 w-2.5 border border-ink ${METHOD_STYLE[m].bar}`} aria-hidden />
                        {METHOD_STYLE[m].label} {formatJmd(o.byMethod[m].total)}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          {d.outlets.some((o) => o.slug.startsWith("club-inn")) && <p className="mt-4 text-xs font-extrabold uppercase tracking-wider text-magenta">Club Inn · 18+ · Drink responsibly</p>}
        </Card>

        <Card kicker={`${dayWord} · by method & provider`} title="Sales by payment method">
          <div className="space-y-3">
            {methodKeys.map((m) => (
              <BarRow
                key={m}
                label={
                  <span className="flex items-center gap-2">
                    <span className={`inline-block h-4 w-4 border-2 border-ink ${METHOD_STYLE[m].bar}`} aria-hidden />
                    {m === "lynk" ? "Lynk" : m === "wipay" ? "WiPay" : METHOD_STYLE[m].label}
                  </span>
                }
                value={d.methodTotals[m]}
                max={methodMax}
                fill={METHOD_STYLE[m].bar}
                right={formatJmd(d.methodTotals[m])}
                sub={m === "lynk" && full ? `web ${formatJmd(d.passes.lynk.total)} · POS ${formatJmd(d.methodTotals.lynk - d.passes.lynk.total)}` : m === "wipay" ? "online pass cards" : m === "credits" ? "spent at outlets" : "at outlets"}
              />
            ))}
          </div>
          <div className={`mt-5 grid gap-4 ${full ? "sm:grid-cols-2" : ""}`}>
            {full && (
              <div className="border-[3px] border-ink">
                <p className="bg-turquoise px-3 py-1 font-display text-lg">Pass sales by provider</p>
                <table className="w-full text-sm">
                  <tbody>
                    {PASS_PROVIDERS.map((p) => (
                      <tr key={p} className="border-t-2 border-ink/20">
                        <th scope="row" className="px-3 py-1 text-left font-extrabold uppercase">
                          {p === "wipay" ? "WiPay" : p === "lynk" ? "Lynk" : p === "comp" ? "Comp" : "Offline"}
                        </th>
                        <td className="px-2 py-1 text-right font-bold text-ink/60">{n(d.passes[p].count)}</td>
                        <td className="px-3 py-1 text-right font-extrabold">{formatJmd(d.passes[p].total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="border-[3px] border-ink">
              <p className="bg-sun px-3 py-1 font-display text-lg">Outlet sales by method</p>
              <table className="w-full text-sm">
                <tbody>
                  {OUTLET_METHODS.map((m) => {
                    const t = d.outlets.reduce((s, o) => s + o.byMethod[m].total, 0);
                    const c = d.outlets.reduce((s, o) => s + o.byMethod[m].count, 0);
                    return (
                      <tr key={m} className="border-t-2 border-ink/20">
                        <th scope="row" className="px-3 py-1 text-left font-extrabold uppercase">
                          {METHOD_STYLE[m].label}
                        </th>
                        <td className="px-2 py-1 text-right font-bold text-ink/60">{n(c)}</td>
                        <td className="px-3 py-1 text-right font-extrabold">{formatJmd(t)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <p className="mt-3 text-xs font-semibold text-ink/60">Top-ups are counted separately (below) so credits aren&apos;t counted twice when they&apos;re spent.</p>
        </Card>
      </div>

      {/* ---------- Top-ups / credits spent vs expired */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card kicker={`${dayWord}${full ? "" : " · at your outlet"}`} title="Top-ups" className="lg:col-span-5">
          <div className="mb-4 flex items-end gap-6">
            <div>
              <Kicker className="text-ink/60">Total</Kicker>
              <BigNum className="text-6xl">{formatJmd(d.topUps.total.total)}</BigNum>
            </div>
            <div>
              <Kicker className="text-ink/60">Count</Kicker>
              <BigNum className="text-6xl text-coral">{n(d.topUps.total.count)}</BigNum>
            </div>
          </div>
          <div className="space-y-3">
            {TOPUP_METHODS.map((m) => (
              <BarRow key={m} label={METHOD_STYLE[m].label} value={d.topUps.byMethod[m].total} max={topMax} fill={METHOD_STYLE[m].bar} right={formatJmd(d.topUps.byMethod[m].total)} sub={`${n(d.topUps.byMethod[m].count)} top-ups`} />
            ))}
          </div>
        </Card>

        <Card kicker={full ? "From the credit ledger" : "Credits spent at your outlet"} title={full ? "Credits spent vs expired" : "Credits spent"} className="lg:col-span-7">
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { label: dayWord, f: d.creditsDay },
              { label: "Last 7 days", f: d.creditsWeek },
            ].map(({ label, f }) => (
              <div key={label} className="border-[3px] border-ink">
                <p className="bg-ink px-3 py-1 font-display text-lg text-sand">{label}</p>
                <div className={`grid ${full ? "grid-cols-2" : "grid-cols-1"} divide-x-[3px] divide-ink`}>
                  <div className="bg-sun px-3 py-2">
                    <Kicker>Spent</Kicker>
                    <BigNum className="text-4xl">
                      <span data-testid={label === dayWord ? "credits-spent" : "credits-spent-week"}>{n(f.spent)}</span>
                    </BigNum>
                  </div>
                  {full && (
                    <div className="bg-ink px-3 py-2 text-white">
                      <Kicker className="text-coral">Expired</Kicker>
                      <BigNum className="text-4xl">
                        <span data-testid={label === dayWord ? "credits-expired" : "credits-expired-week"}>{n(f.expired)}</span>
                      </BigNum>
                    </div>
                  )}
                </div>
                {full && (
                  <p className="border-t-[3px] border-ink px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-ink/70">
                    Loaded {n(f.purchased)} · topped up {n(f.toppedUp)} · adjusted {f.adjustments >= 0 ? "+" : ""}
                    {n(f.adjustments)}
                  </p>
                )}
              </div>
            ))}
          </div>
          {/* 7-day mini chart */}
          <div className="mt-4">
            <div className="flex h-36 items-end gap-2 border-b-[3px] border-ink" aria-label="Credits spent and expired, last 7 days">
              {d.daily.map((x) => (
                <div key={x.date} className="flex h-full flex-1 items-end justify-center gap-1" title={`${x.date}: spent ${n(x.spent)}, expired ${n(x.expired)}`}>
                  <div className="w-1/2 max-w-7 border-2 border-b-0 border-ink bg-sun" style={{ height: `${(x.spent / dailyMax) * 100}%` }} />
                  {full && <div className="w-1/2 max-w-7 border-2 border-b-0 border-ink bg-coral" style={{ height: `${(x.expired / dailyMax) * 100}%` }} />}
                </div>
              ))}
            </div>
            <div className="mt-1 flex gap-2">
              {d.daily.map((x) => (
                <div key={x.date} className={`flex-1 text-center text-[11px] font-extrabold uppercase ${x.date === date ? "text-coral" : ""}`}>
                  {formatJmDate(x.date, { weekday: "short" })}
                  <br />
                  {x.date.slice(8)}
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-4 text-xs font-extrabold uppercase">
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 border-2 border-ink bg-sun" aria-hidden /> Spent
              </span>
              {full && (
                <span className="flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border-2 border-ink bg-coral" aria-hidden /> Expired at {expiry ? formatHhmm(expiry.expiryTime) : "the expiry time"}
                </span>
              )}
            </div>
          </div>
        </Card>
      </div>

      {/* ---------- Credit expiry (super_admin) */}
      {expiry && (
        <Card kicker="Super admin" title="Credit expiry" tone="bg-sand">
          <div className="grid gap-4 md:grid-cols-[1fr_1fr_minmax(16rem,22rem)]">
            <div>
              <Kicker className="text-ink/60">Credits expire daily at</Kicker>
              <BigNum className="text-6xl">{formatHhmm(expiry.expiryTime)}</BigNum>
              <p className="text-sm font-bold">America/Jamaica · scheduled job (Vercel Cron) · change it in Settings</p>
              <p className="mt-3">
                {expiry.state === "done" && <span className="inline-block -rotate-2 border-[3px] border-ink bg-turquoise px-3 py-1 font-display text-2xl">Today&apos;s expiry has run</span>}
                {expiry.state === "scheduled" && <span className="inline-block -rotate-2 border-[3px] border-ink bg-sun px-3 py-1 font-display text-2xl">Not yet — runs at {formatHhmm(expiry.expiryTime)}</span>}
                {expiry.state === "overdue" && <span className="inline-block -rotate-2 border-[3px] border-ink bg-coral px-3 py-1 font-display text-2xl text-white">Overdue — not run yet</span>}
              </p>
            </div>
            <div className="space-y-2 text-sm">
              <p>
                <span className="font-extrabold uppercase">Today&apos;s unexpired credits: </span>
                <span className="font-display text-2xl">{n(expiry.creditsOutstanding)}</span> on {n(expiry.accountsWithCredits)} account{expiry.accountsWithCredits === 1 ? "" : "s"}
              </p>
              <p>
                <span className="font-extrabold uppercase">Accounts expired today: </span>
                {n(expiry.accountsExpiredToday)}
              </p>
              <p>
                <span className="font-extrabold uppercase">Last run: </span>
                {expiry.lastRun ? (
                  <>
                    {formatJmDateTime(expiry.lastRun.at)} by {expiry.lastRun.by}
                    {expiry.lastRun.details && (
                      <>
                        {" "}
                        — {n(Number(expiry.lastRun.details.expiredCredits ?? 0))} credits on {n(Number(expiry.lastRun.details.expiredAccounts ?? 0))} accounts
                        {expiry.lastRun.details.forced ? " (forced, demo)" : ""}
                      </>
                    )}
                  </>
                ) : (
                  "never"
                )}
              </p>
              <p className="text-xs text-ink/70">Leftover credits are forfeited, not refunded. Running the job again is safe: it only expires balances that are still above zero.</p>
            </div>
            <div className="space-y-2">
              {env.demoMode ? (
                <>
                  <ExpiryButton force label={`Run ${formatHhmm(expiry.expiryTime)} expiry now (demo)`} />
                  <p className="text-xs font-semibold text-ink/70">Demo mode: expires today&apos;s credits immediately, ignoring the clock. Now: {formatJmTime(new Date())}.</p>
                </>
              ) : (
                <ExpiryButton force={false} label="Run scheduled expiry check" />
              )}
            </div>
          </div>
        </Card>
      )}

      {/* ---------- Calendar */}
      {full && d.calendar && <BookingCalendar days={d.calendar} today={today} selected={date} />}
    </div>
  );
}

function BookingCalendar({ days, today, selected }: { days: { date: string; booked: number; capacity: number; full: boolean }[]; today: string; selected: string }) {
  const fullCount = days.filter((x) => x.full && x.date >= today).length;
  return (
    <Card
      kicker="Booked people per day · click a day for its guest list"
      title="Calendar"
      actions={
        <div className="flex flex-wrap gap-2 text-[11px] font-extrabold uppercase text-ink">
          <span className="border-2 border-sand bg-white px-1.5">0</span>
          <span className="border-2 border-sand bg-turquoise px-1.5">&lt; 50%</span>
          <span className="border-2 border-sand bg-sun px-1.5">50–79%</span>
          <span className="border-2 border-sand bg-coral px-1.5 text-white">80%+</span>
          <span className="border-2 border-sand bg-ink px-1.5 text-sun">FULL</span>
        </div>
      }
    >
      {fullCount > 0 && <p className="mb-3 font-display text-xl text-coral">{fullCount} upcoming day{fullCount === 1 ? "" : "s"} fully booked — greyed out on the booking site</p>}
      <div className="grid grid-cols-7 gap-1.5">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => (
          <div key={w} className="bg-ink py-1 text-center font-display text-base text-sand">
            {w}
          </div>
        ))}
        {days.map((x, i) => {
          const p = x.capacity > 0 ? x.booked / x.capacity : 0;
          const tone = x.full ? "bg-ink text-sun" : p >= 0.8 ? "bg-coral text-white" : p >= 0.5 ? "bg-sun text-ink" : x.booked > 0 ? "bg-turquoise text-ink" : "bg-white text-ink";
          const past = x.date < today;
          const cell = past ? "bg-sand text-ink/60" : tone;
          const showMonth = i === 0 || x.date.endsWith("-01");
          return (
            <Link
              key={x.date}
              href={`/admin/bookings?date=${x.date}`}
              aria-label={`${formatJmDate(x.date)}: ${x.booked} of ${x.capacity} booked${x.full ? ", fully booked" : ""}`}
              className={`relative flex min-h-[5.25rem] flex-col justify-between border-[3px] p-1.5 hover:-translate-y-0.5 hover:shadow-[3px_3px_0_#0a0a0a] ${cell} ${x.date === selected ? "border-coral outline-[3px] outline-offset-1 outline-ink" : "border-ink"}`}
            >
              <div className="flex items-start justify-between gap-1">
                <span className="font-display text-xl leading-none">
                  {showMonth && <span className="mr-1 text-xs">{formatJmDate(x.date, { month: "short" })}</span>}
                  {Number(x.date.slice(8))}
                </span>
                {x.date === today && <span className="border-2 border-current px-1 text-[9px] font-extrabold uppercase leading-tight">Today</span>}
              </div>
              {x.full ? (
                <span className="font-display text-2xl leading-none text-coral">FULL</span>
              ) : (
                <span className="font-display text-2xl leading-none">
                  {x.booked}
                  <span className="text-sm opacity-70"> / {x.capacity}</span>
                </span>
              )}
              <div className="h-1.5 w-full border border-current">
                <div className="h-full bg-current" style={{ width: `${Math.min(100, p * 100)}%` }} />
              </div>
            </Link>
          );
        })}
      </div>
    </Card>
  );
}
