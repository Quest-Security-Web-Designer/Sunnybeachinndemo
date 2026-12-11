"use client";

import { useState, type ReactNode } from "react";

/** Phones: filters fold behind a "Filters (n)" button. md+: always shown. */
export function FilterDisclosure({ count, children }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="poster-btn mb-2 min-h-11 bg-sun px-4 text-ink md:hidden"
        data-testid="filters-toggle"
      >
        Filters{count > 0 ? ` (${count})` : ""} <span aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      <div className={`${open ? "block" : "hidden"} md:block`}>{children}</div>
    </div>
  );
}
