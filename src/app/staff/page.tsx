import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { GATE_ROLES, REPORT_ROLES, ROLE_LABELS, canUseOutlet } from "@/lib/roles";
import { AgeNotice } from "@/components/brand";
import { formatJmDate, jmDateString } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Staff" };

export default async function StaffHome({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const outlets = (await prisma.outlet.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] })).filter((o) =>
    canUseOutlet(user, o.id),
  );
  const showGate = GATE_ROLES.includes(user.role);
  const showAdmin = REPORT_ROLES.includes(user.role);
  const nothing = !showGate && !showAdmin && outlets.length === 0;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      {sp.denied === "1" && (
        <p role="alert" className="poster-card mb-6 bg-ink px-5 py-4 font-display text-2xl text-sun">
          ACCESS DENIED · <span className="font-sans text-base font-bold normal-case text-white">Your role ({ROLE_LABELS[user.role]}) can&apos;t open that screen.</span>
        </p>
      )}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-extrabold uppercase tracking-[0.25em] text-teal">{formatJmDate(jmDateString())}</p>
          <h1 className="font-display text-6xl sm:text-7xl">Wah gwaan, {greetName(user.name)}!</h1>
        </div>
        <span className="border-[3px] border-ink bg-white px-3 py-1 font-display text-xl">{ROLE_LABELS[user.role]}</span>
      </div>

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {showGate && (
          <Tile href="/staff/gate" className="sunburst bg-teal text-white" kicker="Front gate" title="GATE" sub="Scan passes · check in · wristbands · offline mode" />
        )}
        {outlets.map((o) =>
          o.venue === "MARHABA" ? (
            <Tile
              key={o.id}
              href={`/staff/pos/${o.slug}`}
              className="moroccan-tile text-cream"
              kicker="Restaurant POS"
              title={o.name.toUpperCase()}
              titleClass="text-saffron"
              sub="Orders · credits · card · Lynk · cash · top-ups"
            />
          ) : (
            <Tile
              key={o.id}
              href={`/staff/pos/${o.slug}`}
              className="scanlines bg-club text-white"
              kicker={o.kind === "night_club" ? "Night club POS" : "Bar POS"}
              title={o.name.toUpperCase()}
              titleClass="neon-magenta"
              sub="Orders · credits · card · Lynk · cash · top-ups"
              extra={<AgeNotice className="mt-3 text-acid" />}
            />
          ),
        )}
        {showAdmin && (
          <Tile href="/admin" className="halftone bg-coral text-white" kicker="Reports & settings" title="ADMIN" sub="Board · bookings · activity · menus" />
        )}
      </div>

      {nothing && (
        <p className="poster-card mt-6 bg-white p-5 font-bold">No apps are assigned to your account yet. Ask a manager to set your outlet in Admin → Staff.</p>
      )}
    </main>
  );
}

function Tile({
  href,
  className,
  kicker,
  title,
  sub,
  titleClass = "",
  extra,
}: {
  href: string;
  className: string;
  kicker: string;
  title: string;
  sub: string;
  titleClass?: string;
  extra?: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={`poster-card group flex min-h-56 flex-col justify-between p-6 transition-transform active:translate-x-1 active:translate-y-1 ${className}`}
    >
      <span className="w-fit border-2 border-current px-2 py-0.5 text-xs font-extrabold uppercase tracking-widest">{kicker}</span>
      <span>
        <span className={`block font-display text-5xl leading-none sm:text-6xl ${titleClass}`}>{title}</span>
        <span className="mt-2 block text-sm font-bold">{sub}</span>
        {extra}
      </span>
      <span className="self-end font-display text-3xl" aria-hidden>
        →
      </span>
    </Link>
  );
}

/** "Mrs Dibbs" stays "Mrs Dibbs"; "Kemar Reid" becomes "Kemar". */
function greetName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return /^(mrs?|ms|miss|dr)\.?$/i.test(parts[0] ?? "") ? parts.slice(0, 2).join(" ") : (parts[0] ?? name);
}
