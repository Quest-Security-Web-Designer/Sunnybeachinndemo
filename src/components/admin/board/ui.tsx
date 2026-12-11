import type { ReactNode } from "react";

/** Presentational building blocks for the admin board (server-safe). */

export const OUTLET_STYLE: Record<string, { bar: string; chip: string; label: string }> = {
  marhaba: { bar: "bg-saffron", chip: "bg-chili text-cream", label: "Marhaba" },
  "club-inn-bar": { bar: "bg-magenta", chip: "bg-club text-magenta", label: "Club Inn Bar" },
  "club-inn-night-club": { bar: "bg-cyan", chip: "bg-club text-cyan", label: "Club Inn Night Club" },
};

export const METHOD_STYLE: Record<string, { bar: string; label: string }> = {
  credits: { bar: "bg-sun", label: "Credits" },
  card: { bar: "bg-teal", label: "Card (NCB)" },
  lynk: { bar: "bg-coral", label: "Lynk" },
  wipay: { bar: "bg-turquoise", label: "WiPay card" },
  cash: { bar: "bg-olive", label: "Cash" },
  comp: { bar: "bg-white", label: "Comp" },
  offline: { bar: "bg-sand", label: "Paid offline" },
};

export function Card({ title, kicker, children, className = "", tone = "bg-white", actions }: { title: string; kicker?: string; children: ReactNode; className?: string; tone?: string; actions?: ReactNode }) {
  return (
    <section className={`poster-card flex flex-col ${tone} ${className}`}>
      <header className="flex flex-wrap items-end justify-between gap-2 border-b-[3px] border-ink bg-ink px-4 py-2">
        <div>
          {kicker && <p className="text-[10px] font-extrabold uppercase tracking-[0.25em] text-turquoise">{kicker}</p>}
          <h2 className="font-display text-2xl text-sun">{title}</h2>
        </div>
        {actions}
      </header>
      <div className="flex-1 p-4">{children}</div>
    </section>
  );
}

/** Fat horizontal progress bar with a hard border. */
export function FatBar({ value, max, fill = "bg-coral", track = "bg-white", label, height = "h-8" }: { value: number; max: number; fill?: string; track?: string; label?: string; height?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className={`relative w-full border-[3px] border-ink ${track} ${height}`} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}>
      <div className={`h-full ${fill} border-r-[3px] border-ink`} style={{ width: `${pct}%`, borderRightWidth: pct === 0 || pct === 100 ? 0 : undefined }} />
    </div>
  );
}

/** Labelled horizontal bar row for simple CSS bar charts. */
export function BarRow({ label, value, max, fill, right, sub }: { label: ReactNode; value: number; max: number; fill: string; right: ReactNode; sub?: ReactNode }) {
  const pct = max > 0 ? Math.max(value > 0 ? 1.5 : 0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[9.5rem_minmax(0,1fr)_10.5rem] sm:gap-3">
      <div className="min-w-0 text-sm font-extrabold uppercase leading-tight tracking-wide">{label}</div>
      <div className="order-last col-span-2 h-7 min-w-0 border-[3px] border-ink bg-sand sm:order-none sm:col-span-1">
        <div className={`h-full ${fill}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="min-w-0 text-right">
        <div className="font-display text-2xl leading-none">{right}</div>
        {sub && <div className="text-[11px] font-bold uppercase tracking-wider text-ink/60">{sub}</div>}
      </div>
    </div>
  );
}

export function BigNum({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`font-display leading-[0.85] ${className}`}>{children}</p>;
}

export function Kicker({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`text-xs font-extrabold uppercase tracking-[0.22em] ${className}`}>{children}</p>;
}
