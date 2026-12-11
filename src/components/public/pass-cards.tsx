import Link from "next/link";
import type { PassType } from "@prisma/client";
import type { Settings } from "@/lib/settings";
import { FAMILY_MAX_PEOPLE, PASS_NAMES, PASS_SLUGS, passIncludes } from "@/lib/passes";
import { formatHhmm } from "@/lib/time";
import { formatJmd } from "@/lib/money";
import { creditValueLine } from "@/lib/pass-value";
import { ArrowIcon } from "./icons";

const STYLE: Record<PassType, { card: string; band: string; btn: string; tick: string }> = {
  FAMILY: { card: "bg-white", band: "bg-coral text-white", btn: "bg-coral text-white", tick: "bg-coral" },
  DAY: { card: "bg-sun", band: "bg-ink text-sun", btn: "bg-ink text-sun", tick: "bg-ink" },
  BEACH: { card: "bg-white", band: "bg-teal text-white", btn: "bg-turquoise text-ink", tick: "bg-teal" },
};

/** Live pass prices and credits from settings. Prices are the server's; checkout re-quotes them. */
export function PassCards({ settings }: { settings: Settings }) {
  const exp = formatHhmm(settings.creditExpiryTime);
  const cards: { type: PassType; price: string; unit: string; credits: string; tag?: string; value?: string | null; note?: string }[] = [
    {
      type: "FAMILY",
      price: formatJmd(settings.familyPassPriceJmd),
      unit: `per pass · up to ${FAMILY_MAX_PEOPLE} people`,
      credits: `${settings.familyPassCredits.toLocaleString("en-JM")} credits on one shared QR`,
      tag: "Bring the crew",
      value: creditValueLine(settings.familyPassPriceJmd, settings.familyPassCredits),
      note: `Same price for 1 to ${FAMILY_MAX_PEOPLE} people`,
    },
    {
      type: "DAY",
      price: formatJmd(settings.dayPassPriceJmd),
      unit: "1 person",
      credits: `${settings.dayPassCredits.toLocaleString("en-JM")} credits to spend`,
      tag: "The full day",
      value: creditValueLine(settings.dayPassPriceJmd, settings.dayPassCredits),
    },
    {
      type: "BEACH",
      price: formatJmd(settings.beachAdultPriceJmd),
      unit: `per person 12+ · ${formatJmd(settings.beachChildPriceJmd)} under 12`,
      credits: "Entry only · no credits",
    },
  ];
  return (
    <>
      <div className="grid gap-8 lg:grid-cols-3">
        {cards.map((c) => {
          const st = STYLE[c.type];
          return (
            <article key={c.type} className={`poster-card relative flex flex-col ${st.card}`} aria-labelledby={`pass-${c.type}`}>
              {c.tag && (
                <span className="absolute -top-4 right-3 rotate-3 border-[3px] border-ink bg-turquoise px-2 py-0.5 font-display text-lg text-ink">{c.tag}</span>
              )}
              <div className={`border-b-[3px] border-ink px-5 py-4 ${st.band}`}>
                <h3 id={`pass-${c.type}`} className="font-display text-4xl">
                  {PASS_NAMES[c.type]}
                </h3>
                <p className="mt-1 text-sm font-extrabold uppercase tracking-wider">{c.credits}</p>
              </div>
              <div className="flex flex-1 flex-col px-5 py-5">
                <p className="font-display text-6xl leading-none">{c.price}</p>
                <p className="mt-1 text-sm font-bold">{c.unit}</p>
                {c.note && (
                  <p className="mt-2 inline-block self-start border-2 border-ink bg-turquoise px-2 py-0.5 text-xs font-extrabold uppercase tracking-wider text-ink">{c.note}</p>
                )}
                {c.value && (
                  <p className="mt-3 flex items-start gap-2 border-[3px] border-ink bg-sand px-3 py-2 text-sm font-extrabold" data-testid={`value-${c.type}`}>
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center border-2 border-ink bg-sun font-display text-base leading-none" aria-hidden="true">
                      ↺
                    </span>
                    <span>{c.value}</span>
                  </p>
                )}
                {c.type === "BEACH" && (
                  <p className="mt-3 border-[3px] border-ink bg-sand px-3 py-2 text-sm font-extrabold">
                    Beach Entry is ENTRY ONLY. It does not include credits. Not the same as the Single Day Pass.
                  </p>
                )}
                <ul className="mt-4 flex-1 space-y-2 text-[15px] leading-snug">
                  {passIncludes(c.type, settings).map((line) => (
                    <li key={line} className="flex gap-2">
                      <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 border-2 border-ink ${st.tick}`} aria-hidden="true" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
                <Link href={`/book?pass=${PASS_SLUGS[c.type]}`} className={`poster-btn mt-6 w-full ${st.btn}`}>
                  Book {PASS_NAMES[c.type]} <ArrowIcon />
                </Link>
              </div>
            </article>
          );
        })}
      </div>
      <div className="mt-10 flex flex-col gap-3 border-[3px] border-ink bg-ink p-5 text-sand sm:flex-row sm:items-center">
        <span className="shrink-0 whitespace-nowrap font-display text-5xl leading-none text-sun">{exp}</span>
        <p className="text-sm font-bold sm:text-base">
          Credits are for the booked day only and can be spent at Marhaba, Club Inn Bar and Club Inn Night Club. They{" "}
          <span className="text-sun">expire at {exp} (Jamaica time)</span>. Leftover credits are not refunded. 1 credit = J$1. Evening purchases are paid by card,
          Lynk or cash.
        </p>
      </div>
    </>
  );
}
