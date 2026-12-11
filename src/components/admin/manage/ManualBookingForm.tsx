"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { FAMILY_MAX_PEOPLE, MANUAL_MAX_PER_BOOKING, PASS_NAMES } from "@/lib/passes";
import { ErrorBox, errText } from "./client";

type PassType = "FAMILY" | "DAY" | "BEACH";
const input = "w-full border-[3px] border-ink bg-white px-3 py-2.5 text-lg font-semibold focus:outline-none focus:ring-4 focus:ring-coral/50";
const lbl = "text-xs font-extrabold uppercase tracking-wider";

export function ManualBookingForm(props: {
  today: string;
  prices: { FAMILY: number; DAY: number; beachAdult: number; beachChild: number };
  credits: { FAMILY: number; DAY: number };
  capacity: number;
  remaining: Record<string, number>;
}) {
  const router = useRouter();
  const [pass, setPass] = useState<PassType>("FAMILY");
  const [date, setDate] = useState(props.today);
  const [headcount, setHeadcount] = useState(4);
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [source, setSource] = useState<"comp" | "paid_offline">("paid_offline");
  const [amount, setAmount] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState(false);

  const people = pass === "FAMILY" ? headcount : pass === "DAY" ? 1 : adults + children;
  const quoted = pass === "FAMILY" ? props.prices.FAMILY : pass === "DAY" ? props.prices.DAY : adults * props.prices.beachAdult + children * props.prices.beachChild;
  const credits = pass === "BEACH" ? 0 : props.credits[pass];
  const remaining = props.remaining[date];
  const tooMany = remaining !== undefined && people > remaining;
  const amountNum = amount.trim() === "" ? quoted : Number(amount);
  const amountBad = source === "paid_offline" && (!Number.isInteger(amountNum) || amountNum < 0);

  const dateNote = useMemo(() => {
    if (remaining === undefined) return "Outside the usual booking window: capacity is still checked when you save.";
    if (remaining <= 0) return `FULLY BOOKED (${props.capacity}/${props.capacity}).`;
    return `${remaining} of ${props.capacity} spots left.`;
  }, [remaining, props.capacity]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFull(false);
    setBusy(true);
    try {
      const r = await api<{ id: string }>("/api/admin/bookings", {
        passType: pass,
        visitDate: date,
        headcount: pass === "FAMILY" ? headcount : pass === "DAY" ? 1 : undefined,
        adults: pass === "BEACH" ? adults : undefined,
        children: pass === "BEACH" ? children : undefined,
        name,
        email,
        phone,
        source,
        amountJmd: source === "paid_offline" ? amountNum : 0,
        notes: notes || undefined,
        sendEmail: sendEmail && !!email,
      });
      router.push(`/admin/bookings/${r.id}`);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && (err.data as { code?: string })?.code === "capacity") setFull(true);
      setError(errText(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div className="poster-card flex flex-col gap-5 bg-white p-5">
        <fieldset>
          <legend className={lbl}>Pass</legend>
          <div className="mt-1 grid grid-cols-3 gap-2">
            {(["FAMILY", "DAY", "BEACH"] as PassType[]).map((p) => (
              <button
                type="button"
                key={p}
                aria-pressed={pass === p}
                onClick={() => setPass(p)}
                className={`border-[3px] border-ink px-3 py-3 text-left font-display text-xl leading-none ${pass === p ? "bg-sun shadow-[4px_4px_0_#0a0a0a]" : "bg-sand"}`}
              >
                {PASS_NAMES[p]}
                <span className="mt-1 block font-sans text-xs font-bold normal-case">
                  {p === "FAMILY" ? `${formatJmd(props.prices.FAMILY)} · up to ${FAMILY_MAX_PEOPLE}` : p === "DAY" ? `${formatJmd(props.prices.DAY)} · 1 person` : `${formatJmd(props.prices.beachAdult)} / ${formatJmd(props.prices.beachChild)} · entry only`}
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className={lbl}>Visit date</span>
            <input type="date" required min={props.today} value={date} onChange={(e) => setDate(e.target.value)} className={input} />
            <span className={`text-xs font-bold ${remaining !== undefined && remaining <= 0 ? "text-chili" : "text-ink/70"}`}>{dateNote}</span>
          </label>
          {pass === "FAMILY" && (
            <label className="flex flex-col gap-1">
              <span className={lbl}>People (1-{FAMILY_MAX_PEOPLE}, hard cap)</span>
              <select value={headcount} onChange={(e) => setHeadcount(Number(e.target.value))} className={input}>
                {Array.from({ length: FAMILY_MAX_PEOPLE }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          {pass === "DAY" && (
            <div className="flex flex-col gap-1">
              <span className={lbl}>People</span>
              <p className="border-[3px] border-ink bg-sand px-3 py-2.5 text-lg font-bold">1 person</p>
            </div>
          )}
          {pass === "BEACH" && (
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className={lbl}>Aged 12+</span>
                <input type="number" min={1} max={MANUAL_MAX_PER_BOOKING} required value={adults} onChange={(e) => setAdults(Math.max(0, Math.floor(Number(e.target.value) || 0)))} className={input} />
              </label>
              <label className="flex flex-col gap-1">
                <span className={lbl}>Under 12</span>
                <input type="number" min={0} max={MANUAL_MAX_PER_BOOKING} value={children} onChange={(e) => setChildren(Math.max(0, Math.floor(Number(e.target.value) || 0)))} className={input} />
              </label>
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1 sm:col-span-3">
            <span className={lbl}>Guest name (lead guest)</span>
            <input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={input} autoComplete="off" />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className={lbl}>Email (optional)</span>
            <input type="email" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} className={input} autoComplete="off" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={lbl}>Phone / WhatsApp (optional)</span>
            <input type="tel" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} className={input} autoComplete="off" />
          </label>
        </div>

        <fieldset>
          <legend className={lbl}>Source</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {(
              [
                ["paid_offline", "Paid offline", "Paid by bank transfer, cash on arrival, etc."],
                ["comp", "Comp", "Free: guests of the house, promo, partners."],
              ] as const
            ).map(([v, t, d]) => (
              <button type="button" key={v} aria-pressed={source === v} onClick={() => setSource(v)} className={`border-[3px] border-ink px-3 py-3 text-left ${source === v ? "bg-turquoise shadow-[4px_4px_0_#0a0a0a]" : "bg-sand"}`}>
                <span className="block font-display text-xl">{t}</span>
                <span className="text-xs font-semibold">{d}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {source === "paid_offline" && (
          <label className="flex flex-col gap-1">
            <span className={lbl}>Amount received (JMD, whole number)</span>
            <input inputMode="numeric" pattern="[0-9]*" placeholder={String(quoted)} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))} className={input} />
            <span className="text-xs font-bold text-ink/70">Leave blank to use the quoted price ({formatJmd(quoted)}).</span>
          </label>
        )}

        <label className="flex flex-col gap-1">
          <span className={lbl}>Notes (who sent the list, arrangements…)</span>
          <textarea rows={3} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} className={input} />
        </label>

        <label className="flex items-center gap-3 font-bold">
          <input type="checkbox" className="size-6 accent-coral" checked={sendEmail && !!email} onChange={(e) => setSendEmail(e.target.checked)} disabled={!email} />
          Email the confirmation and QR code to the guest {!email && <span className="text-xs text-ink/60">(add an email first)</span>}
        </label>
      </div>

      <aside className="flex flex-col gap-4">
        <div className="poster-card sunburst-dark bg-sun p-5">
          <p className={lbl}>Summary</p>
          <p className="mt-1 font-display text-4xl">{PASS_NAMES[pass]}</p>
          <ul className="mt-3 space-y-1 text-sm font-bold">
            <li>
              {people} {people === 1 ? "person" : "people"} on {date || "—"}
            </li>
            <li>Quoted price: {formatJmd(quoted)}</li>
            <li>Charged: {source === "comp" ? "J$0 (comp)" : amountBad ? "—" : formatJmd(amountNum)}</li>
            <li>Credits loaded: {credits ? `${credits.toLocaleString("en-JM")} credits` : "none (entry only)"}</li>
            <li>Counts toward the daily cap of {props.capacity} people.</li>
          </ul>
        </div>
        {full && (
          <div role="alert" className="poster-card bg-ink p-5 text-white">
            <p className="font-display text-4xl text-coral">DATE IS FULL</p>
            <p className="mt-2 font-semibold">{error}</p>
            <p className="mt-2 text-sm">Pick another date, or reduce the number of people.</p>
          </div>
        )}
        {!full && <ErrorBox error={error} />}
        {tooMany && !full && <p className="border-[3px] border-ink bg-coral px-3 py-2 font-bold text-white">Only {remaining} spots left on this date.</p>}
        <button type="submit" disabled={busy || amountBad || people < 1} className="poster-btn bg-coral py-4 text-2xl text-white">
          {busy ? "Saving…" : "Create booking"}
        </button>
      </aside>
    </form>
  );
}
