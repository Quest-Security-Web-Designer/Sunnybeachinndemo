import Link from "next/link";
import type { ReactNode } from "react";
import { FilterDisclosure } from "./FilterDisclosure";

/** Server-safe presentational helpers for the admin management screens (tablet/desktop). */

export function PageHead({ kicker, title, children }: { kicker?: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        {kicker && <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-coral">{kicker}</p>}
        <h1 className="font-display text-5xl text-ink sm:text-6xl">{title}</h1>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Panel({ title, children, className = "", tone = "white", actions }: { title?: string; children: ReactNode; className?: string; tone?: "white" | "sun" | "sand"; actions?: ReactNode }) {
  const bg = tone === "sun" ? "bg-sun" : tone === "sand" ? "bg-sand" : "bg-white";
  return (
    <section className={`poster-card ${bg} ${className}`}>
      {title && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-ink bg-ink px-4 py-2">
          <h2 className="font-display text-2xl text-sun">{title}</h2>
          {actions}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

const STATUS_STYLES: Record<string, string> = {
  confirmed: "bg-turquoise text-ink",
  pending_payment: "bg-sun text-ink",
  expired_unpaid: "bg-sand text-ink/70",
  payment_failed: "bg-coral text-white",
  cancelled: "bg-ink text-white",
  booking_cancelled: "bg-ink/15 text-ink/70 border-ink/50",
  pending: "bg-sun text-ink",
  checked_in: "bg-turquoise text-ink",
  expired: "bg-ink text-white",
  succeeded: "bg-turquoise text-ink",
  failed: "bg-coral text-white",
  refunded: "bg-ink text-white",
  paid: "bg-turquoise text-ink",
  active: "bg-turquoise text-ink",
  inactive: "bg-ink text-white",
  linked: "bg-turquoise text-ink",
  free: "bg-sun text-ink",
  deactivated: "bg-coral text-white",
  comp: "bg-white text-ink",
  paid_offline: "bg-white text-ink",
  online: "bg-white text-ink",
  sent: "bg-turquoise text-ink",
  logged: "bg-sun text-ink",
  refund_due: "bg-chili text-white",
};

export const STATUS_LABELS: Record<string, string> = {
  pending_payment: "Awaiting payment",
  expired_unpaid: "Expired (unpaid)",
  payment_failed: "Payment failed",
  checked_in: "Checked in",
  paid_offline: "Paid offline",
};

export function StatusPill({ status, label }: { status: string; label?: string }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap border-2 border-ink px-2 py-0.5 text-xs font-extrabold uppercase tracking-wider ${STATUS_STYLES[status] ?? "bg-white text-ink"}`}>
      {label ?? STATUS_LABELS[status] ?? status.replace(/_/g, " ")}
    </span>
  );
}

export function Stat({ label, value, tone = "white" }: { label: string; value: ReactNode; tone?: "white" | "sun" | "coral" | "turquoise" | "teal" }) {
  const bg = { white: "bg-white text-ink", sun: "bg-sun text-ink", coral: "bg-coral text-white", turquoise: "bg-turquoise text-ink", teal: "bg-teal text-white" }[tone];
  return (
    <div className={`poster-card ${bg} px-4 py-3`}>
      <p className="text-xs font-extrabold uppercase tracking-[0.2em]">{label}</p>
      <p className="font-display text-4xl leading-none">{value}</p>
    </div>
  );
}

export function DL({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="font-extrabold uppercase tracking-wider text-ink/60">{k}</dt>
          <dd className="font-semibold break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A simple GET filter bar: plain HTML form. Pass `active` (number of filters in use) to fold it
 * behind a "Filters (n)" button on phones; without it the bar is always shown.
 */
export function FilterBar({ children, action, active }: { children: ReactNode; action: string; active?: number }) {
  const form = (
    <form action={action} method="get" className={`poster-card flex flex-wrap items-end gap-3 bg-sun p-3 ${active === undefined ? "mb-5" : ""}`}>
      {children}
      <button className="poster-btn bg-ink text-sun">Filter</button>
      <Link href={action} className="px-2 py-3 text-sm font-extrabold uppercase underline">
        Reset
      </Link>
    </form>
  );
  return active === undefined ? form : <FilterDisclosure count={active}>{form}</FilterDisclosure>;
}

/** Empty result that says what was searched for and offers a way out. */
export function EmptyState({ noun, q, filters = [], clearHref }: { noun: string; q?: string; filters?: string[]; clearHref?: string }) {
  const filtered = !!q || filters.length > 0;
  return (
    <div className="p-6 text-center" data-testid="empty-state">
      <p className="font-display text-2xl text-ink/70">
        {q ? `No ${noun} match "${q}"` : filtered ? `No ${noun} match these filters` : `No ${noun} yet`}
      </p>
      {filters.length > 0 && <p className="mt-1 text-sm font-bold text-ink/60">{filters.join(" · ")}</p>}
      {filtered && clearHref && (
        <Link href={clearHref} className="poster-btn mt-3 inline-flex bg-sun text-ink">
          Clear filters
        </Link>
      )}
    </div>
  );
}

/** Phone-size card list used in place of a wide table below md. */
export function CardList({ children, empty }: { children: ReactNode; empty?: ReactNode }) {
  return (
    <div className="md:hidden">
      {empty ? <div className="poster-card bg-white">{empty}</div> : <ul className="grid gap-3">{children}</ul>}
    </div>
  );
}

export function CardItem({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <li className={`poster-card bg-white p-3 text-sm ${className}`}>{children}</li>;
}

export const inputCls = "w-full border-[3px] border-ink bg-white px-3 py-2 text-base font-semibold text-ink focus:outline-none focus:ring-4 focus:ring-coral/50";
export const labelCls = "block text-xs font-extrabold uppercase tracking-wider";

export function FField({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className={labelCls}>{label}</span>
      {children}
    </label>
  );
}

export function Table({ head, children, empty, desktopOnly }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode; desktopOnly?: boolean }) {
  return (
    <div className={`poster-card overflow-x-auto bg-white ${desktopOnly ? "hidden md:block" : ""}`}>
      <table className="w-full min-w-[720px] border-collapse text-left text-sm">
        <thead className="bg-ink text-sand">
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className="whitespace-nowrap px-3 py-2 font-display text-lg font-normal tracking-wide">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-b-2 [&>tr]:border-ink/15 [&>tr:nth-child(even)]:bg-sand/50 [&_td]:px-3 [&_td]:py-2 [&_td]:align-top">
          {children}
        </tbody>
      </table>
      {empty === true ? (
        <p className="p-6 text-center font-display text-2xl text-ink/50">NOTHING HERE YET</p>
      ) : typeof empty === "string" ? (
        <p className="p-6 text-center font-display text-2xl text-ink/50">{empty}</p>
      ) : empty ? (
        empty
      ) : null}
    </div>
  );
}

export function Pager({ page, pages, base, params }: { page: number; pages: number; base: string; params: Record<string, string | undefined> }) {
  if (pages <= 1) return null;
  const href = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    q.set("page", String(p));
    return `${base}?${q.toString()}`;
  };
  return (
    <nav className="mt-4 flex items-center gap-3" aria-label="Pages">
      {page > 1 && (
        <Link className="poster-btn bg-white text-ink" href={href(page - 1)}>
          ← Prev
        </Link>
      )}
      <span className="font-display text-xl">
        PAGE {page} / {pages}
      </span>
      {page < pages && (
        <Link className="poster-btn bg-white text-ink" href={href(page + 1)}>
          Next →
        </Link>
      )}
    </nav>
  );
}

export function sp(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s.trim().slice(0, 100) : undefined;
}

export const METHOD_LABELS: Record<string, string> = {
  wipay: "WiPay card",
  lynk: "Lynk",
  comp: "Comp",
  offline: "Paid offline",
  card: "Card (NCB)",
  cash: "Cash",
  credits: "Credits",
};
