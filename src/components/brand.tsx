import Link from "next/link";
import type { ReactNode } from "react";

/** Shared brand primitives. Venue-specific components live in components/public, components/staff, components/admin. */

export function InnWordmark({ className = "", dark = false }: { className?: string; dark?: boolean }) {
  return (
    <Link href="/" className={`inline-flex flex-col leading-none ${className}`} aria-label="Sunny Beach Inn home">
      <span className={`font-display text-3xl tracking-wide ${dark ? "text-sun" : "text-ink"}`}>SUNNY BEACH INN</span>
      <span className={`text-[10px] font-extrabold uppercase tracking-[0.25em] ${dark ? "text-turquoise" : "text-coral"}`}>Cutlass Bay · Ocho Rios</span>
    </Link>
  );
}

/** Club Inn has no logo yet: always set as bold display type. */
export function ClubInnWordmark({ className = "" }: { className?: string }) {
  return <span className={`font-display tracking-wider neon-magenta ${className}`}>CLUB INN</span>;
}

export function MarhabaWordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex flex-col leading-none ${className}`}>
      <span className="font-display text-saffron tracking-wider">MARHABA</span>
      <span className="text-[10px] font-extrabold uppercase tracking-[0.25em] text-cream">مرحبا · welcome</span>
    </span>
  );
}

/** Required on all Club Inn and alcohol content. */
export function AgeNotice({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 border-2 border-current px-2 py-0.5 text-xs font-extrabold uppercase tracking-wider ${className}`} role="note">
      18+ · Drink responsibly
    </span>
  );
}

export function Pill({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center border-2 border-ink px-2 py-0.5 text-xs font-extrabold uppercase tracking-wider ${className}`}>{children}</span>;
}

export function Stamp({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`inline-block -rotate-3 border-[3px] border-current px-3 py-1 font-display text-2xl ${className}`}>{children}</span>;
}
