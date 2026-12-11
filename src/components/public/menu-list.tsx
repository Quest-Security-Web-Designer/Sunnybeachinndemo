import { formatJmd, formatUsdCents } from "@/lib/money";
import type { PublicMenuSection } from "./menu-data";

type Theme = "marhaba" | "club";

const T = {
  marhaba: {
    card: "border-[3px] border-night bg-cream shadow-[6px_6px_0_#14213D]",
    head: "bg-night text-saffron",
    name: "text-night",
    desc: "text-night/70",
    jmd: "text-chili",
    usd: "text-night/70",
    leader: "border-night/30",
    badge: "border-chili bg-chili text-cream",
    age: "text-cream",
  },
  club: {
    card: "border-[3px] border-cyan bg-club shadow-[6px_6px_0_#FF1F8E]",
    head: "bg-magenta text-white",
    name: "text-white",
    desc: "text-white/70",
    jmd: "text-acid",
    usd: "text-cyan",
    leader: "border-white/25",
    badge: "border-magenta text-magenta",
    age: "text-white",
  },
} as const;

/**
 * Public menu: both JMD (credits) and the USD reference price. Alcohol items are marked 18+.
 * The full "18+ · Drink responsibly" notice is shown once per page by the caller (hero + above
 * the drinks block), not on every section header.
 */
export function MenuList({ sections, theme, emptyText }: { sections: PublicMenuSection[]; theme: Theme; emptyText?: string }) {
  const t = T[theme];
  if (sections.length === 0) {
    return <p className={`p-6 font-bold ${t.card} ${t.name}`}>{emptyText ?? "The menu is being updated. Ask our staff what's on today."}</p>;
  }
  return (
    <div className="grid items-start gap-8 md:grid-cols-2">
      {sections.map((s) => (
        <section key={s.category} className={t.card} aria-labelledby={`cat-${slug(s.category)}`}>
          <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2 ${t.head}`}>
            <h3 id={`cat-${slug(s.category)}`} className="font-display text-3xl">
              {s.category}
            </h3>
            {s.hasAlcohol && (
              <span className={`border-2 border-current px-1.5 text-xs font-black leading-5 ${t.age}`} aria-label="18 and over only">
                18+
              </span>
            )}
          </div>
          <ul className="divide-y-2 divide-dashed divide-current/10 px-4">
            {s.items.map((i) => (
              <li key={i.id} className="py-3">
                <div className="flex items-baseline gap-2">
                  <span className={`text-lg font-extrabold leading-tight ${t.name}`}>
                    {i.name}
                    {i.is18Plus && (
                      <span className={`ml-2 inline-block border-2 px-1 align-middle text-[10px] font-black leading-4 ${t.badge}`} aria-label="Alcohol, 18 and over only">
                        18+
                      </span>
                    )}
                  </span>
                  <span className={`mb-1 flex-1 border-b-2 border-dotted ${t.leader}`} aria-hidden="true" />
                  <span className="shrink-0 text-right">
                    <span className={`block font-display text-2xl leading-none ${t.jmd}`}>{formatJmd(i.priceJmd)}</span>
                    {i.priceUsdCents != null && <span className={`block text-xs font-bold ${t.usd}`}>{formatUsdCents(i.priceUsdCents)}</span>}
                  </span>
                </div>
                {i.description && <p className={`mt-1 text-sm ${t.desc}`}>{i.description}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}
