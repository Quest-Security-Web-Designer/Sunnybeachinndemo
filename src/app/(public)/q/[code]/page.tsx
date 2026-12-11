import type { Metadata } from "next";
import Link from "next/link";
import { clientIp } from "@/lib/auth";
import { DIRECTIONS_URL, INN } from "@/lib/business";
import { formatJmd } from "@/lib/money";
import { PASS_NAMES } from "@/lib/passes";
import { resolveScan } from "@/lib/scan";
import { formatJmDate, formatJmTime } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "QR code status", robots: { index: false, follow: false } };

/**
 * What a phone camera opens when it scans a booking QR. Server-side validation only (resolveScan:
 * HMAC + DB lookup, rate-limited per IP, logged). Shows NO personal data: only pass type, date and,
 * once checked in, the remaining credit balance.
 */
export default async function QrStatusPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  let raw = code;
  try {
    raw = decodeURIComponent(code);
  } catch {
    /* keep raw */
  }
  const r = await resolveScan(raw.slice(0, 200), { action: "public_view", ip: await clientIp(), location: "public" });
  const a = r.account;
  const pass = a ? PASS_NAMES[a.passType] : null;

  if (r.ok) {
    const s = r.account;
    return (
      <Poster tone="bg-turquoise" kicker={pass ?? ""} title="Valid today" icon="✓">
        <p className="text-xl font-extrabold">{formatJmDate(s.visitDate)}</p>
        <p className="mt-2 font-bold">{s.status === "checked_in" ? "Checked in at the gate. Enjoy the day!" : "Show this QR at the gate to check in."}</p>
        {s.status === "checked_in" && s.balance > 0 && !s.creditsExpired && (
          <div className="mt-5 border-[3px] border-ink bg-white p-4">
            <p className="text-xs font-extrabold uppercase tracking-widest">Credits left</p>
            <p className="font-display text-6xl leading-none">{formatJmd(s.balance)}</p>
            <p className="mt-1 text-sm font-bold">Expire at {formatJmTime(new Date(s.creditsExpireAt))} today.</p>
          </div>
        )}
        {s.status === "checked_in" && s.creditsExpired && <p className="mt-4 border-[3px] border-ink bg-white p-3 font-bold">Today&apos;s credits have expired. Outlets take card, Lynk or cash.</p>}
      </Poster>
    );
  }

  switch (r.result) {
    case "not_yet_valid": {
      const shortDate = formatJmDate(a!.visitDate, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
      return (
        <Poster tone="bg-turquoise" kicker={pass ?? ""} title="You're all set ✓">
          <p className="font-display text-5xl leading-none sm:text-6xl" data-testid="visit-date">
            {formatJmDate(a!.visitDate, { weekday: "short", day: "numeric", month: "short" })}
          </p>
          <p className="mt-4 border-[3px] border-ink bg-white p-3 font-bold">
            This QR code is not valid until {shortDate}. Bring it to the gate on the day and we&apos;ll check you in.
          </p>
          <p className="mt-3 font-bold">See you at Cutlass Bay!</p>
          <div className="mt-5 flex flex-col gap-3 sm:flex-row">
            <a href={DIRECTIONS_URL} target="_blank" rel="noopener noreferrer" className="poster-btn bg-sun">
              Get directions
            </a>
            <a href={INN.whatsappUrl} className="poster-btn bg-[#25D366] text-ink">
              WhatsApp us
            </a>
          </div>
        </Poster>
      );
    }
    case "expired":
      return (
        <Poster tone="bg-ink text-sand" kicker={pass ?? ""} title="Expired" icon="✕">
          <p className="font-bold">This code was valid on {formatJmDate(a!.visitDate)}.</p>
          <Link href="/book" className="poster-btn mt-5 bg-coral text-white">
            Book another day
          </Link>
        </Poster>
      );
    case "cancelled":
      return (
        <Poster tone="bg-coral text-white" kicker={pass ?? ""} title="Not valid" icon="✕">
          <p className="font-bold">This booking is not active. WhatsApp us if you think this is a mistake.</p>
        </Poster>
      );
    case "rate_limited":
      return (
        <Poster tone="bg-sun" kicker="" title="Slow down">
          <p className="font-bold">Too many checks from this connection. Wait a minute and try again.</p>
        </Poster>
      );
    default:
      return (
        <Poster tone="bg-coral text-white" kicker="" title="Invalid code" icon="✕">
          <p className="font-bold">This is not a valid Sunny Beach Inn booking QR code.</p>
        </Poster>
      );
  }
}

function Poster({ tone, kicker, title, icon, children }: { tone: string; kicker: string; title: string; icon?: string; children: React.ReactNode }) {
  return (
    <div className="sunburst-dark bg-sand px-4 py-10">
      <div className={`poster-card mx-auto max-w-xl p-6 sm:p-8 ${tone}`}>
        {kicker && <p className="text-sm font-extrabold uppercase tracking-[0.25em]">{kicker}</p>}
        <div className="mt-1 flex items-start gap-3">
          {icon && (
            <span className="flex h-14 w-14 shrink-0 items-center justify-center border-[3px] border-current font-display text-4xl" aria-hidden="true">
              {icon}
            </span>
          )}
          <h1 className="font-display text-6xl leading-[0.88] sm:text-7xl">{title}</h1>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}
