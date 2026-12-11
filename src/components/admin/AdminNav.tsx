"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** Admin section nav: highlights the current section, scrolls it into view on phones, and fades the right edge as a scroll hint. */
export function AdminNav({ items }: { items: { href: string; label: string }[] }) {
  const pathname = usePathname() ?? "";
  const activeRef = useRef<HTMLAnchorElement>(null);
  // "/admin" is only active on the board itself; other sections also cover their sub-pages.
  const isActive = (href: string) => (href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`));

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [pathname]);

  return (
    <div className="relative bg-ink">
      <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto px-2 [scrollbar-width:none]">
        {items.map((n) => {
          const active = isActive(n.href);
          return (
            <Link
              key={n.href}
              ref={active ? activeRef : undefined}
              href={n.href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-11 items-center whitespace-nowrap px-3 font-display text-lg ${active ? "bg-sun text-ink" : "text-sand hover:bg-coral hover:text-ink"}`}
            >
              {n.label}
            </Link>
          );
        })}
        <span className="w-8 shrink-0" aria-hidden />
      </nav>
      <span className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-ink to-transparent" aria-hidden />
    </div>
  );
}
