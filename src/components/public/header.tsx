import Link from "next/link";
import { InnWordmark } from "@/components/brand";

export const NAV = [
  { href: "/#passes", label: "Passes" },
  { href: "/#inn", label: "The Inn" },
  { href: "/marhaba", label: "Marhaba" },
  { href: "/club-inn", label: "Club Inn" },
  { href: "/#nearby", label: "Nearby" },
  { href: "/#contact", label: "Contact" },
] as const;

/** Sticky poster-style header. No client JS: on phones the nav is a horizontally scrollable strip. */
export function PublicHeader() {
  return (
    <header className="no-print sticky top-0 z-40 border-b-[3px] border-ink bg-sun">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2">
        <InnWordmark className="[&>span:first-child]:text-2xl sm:[&>span:first-child]:text-3xl" />
        <nav aria-label="Main" className="hidden lg:block">
          <ul className="flex items-center gap-1">
            {NAV.map((n) => (
              <li key={n.href}>
                <Link href={n.href} className="px-3 py-2 text-sm font-extrabold uppercase tracking-wider hover:bg-ink hover:text-sun">
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <Link href="/book" className="poster-btn shrink-0 bg-coral px-3 py-1.5 text-lg text-white sm:px-5 sm:py-2 sm:text-xl">
          Book a pass
        </Link>
      </div>
      <nav aria-label="Sections" className="border-t-[3px] border-ink bg-ink lg:hidden">
        <ul className="flex snap-x gap-0 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
          {NAV.map((n) => (
            <li key={n.href} className="snap-start">
              <Link href={n.href} className="block px-3.5 py-2.5 text-[13px] font-extrabold uppercase tracking-wider text-sun active:bg-coral active:text-white">
                {n.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
