import type { Metadata } from "next";
import Link from "next/link";
import { AgeNotice } from "@/components/brand";
import { ArrowIcon, ExternalIcon } from "@/components/public/icons";
import { loadPublicMenu } from "@/components/public/menu-data";
import { MenuList } from "@/components/public/menu-list";
import { MARHABA } from "@/lib/business";
import { IMAGES } from "@/lib/images";
import { getSettings } from "@/lib/settings";
import { formatHhmm } from "@/lib/time";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Marhaba restaurant",
  description: `Marhaba at Sunny Beach Inn: ${MARHABA.tagline}. Dine-in, take-out, delivery and private events in Ocho Rios.`,
};

export default async function MarhabaPage() {
  const [sections, settings] = await Promise.all([loadPublicMenu("marhaba"), getSettings()]);
  const food = sections.filter((s) => !s.hasAlcohol);
  const drinks = sections.filter((s) => s.hasAlcohol);
  const exp = formatHhmm(settings.creditExpiryTime);

  return (
    <div className="bg-cream text-night">
      {/* HERO */}
      <section className="moroccan-tile relative overflow-hidden border-b-[3px] border-night">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 pb-12 pt-10 md:grid-cols-[1.1fr_1fr] md:items-center md:py-20">
          <div className="border-[3px] border-saffron bg-night/95 p-5 shadow-[8px_8px_0_#C8361A] sm:p-8">
            <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-saffron">At Sunny Beach Inn · Ocho Rios</p>
            <h1 className="mt-3 font-display text-[5.5rem] leading-[0.82] text-saffron sm:text-9xl">Marhaba</h1>
            <p className="mt-1 font-display text-4xl text-cream" lang="ar" dir="rtl">
              مرحبا
            </p>
            <p className="mt-4 font-display text-3xl leading-[0.95] text-cream sm:text-4xl">
              Jamaican Centered with a <span className="text-saffron">Mediterranean Flair</span>
            </p>
            <p className="mt-4 border-l-4 border-chili pl-3 font-semibold text-cream/90">{MARHABA.meaning} Come hungry, leave like family.</p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <a href="#menu" className="poster-btn border-night bg-saffron text-night">
                The menu <ArrowIcon />
              </a>
              <a href={`tel:${MARHABA.phoneTel}`} className="poster-btn border-night bg-chili text-cream">
                Call {MARHABA.phone}
              </a>
            </div>
          </div>
          <figure>
            <img
              src={IMAGES.marhabaDining.src}
              alt={IMAGES.marhabaDining.alt}
              width={1200}
              height={800}
              className="block h-auto w-full rotate-1 border-[3px] border-saffron shadow-[8px_8px_0_#6B7F3A]"
            />
          </figure>
        </div>
      </section>

      {/* SERVICES */}
      <section className="border-b-[3px] border-night bg-saffron" aria-labelledby="services">
        <div className="mx-auto max-w-6xl px-4 py-10">
          <h2 id="services" className="font-display text-5xl sm:text-6xl">
            How you like it
          </h2>
          <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {MARHABA.services.map((s, i) => (
              <li key={s} className={i === MARHABA.services.length - 1 && MARHABA.services.length % 2 === 1 ? "col-span-2 sm:col-span-1" : ""}>
                <a
                  href={`tel:${MARHABA.phoneTel}`}
                  aria-label={`${s}: call Marhaba on ${MARHABA.phone}`}
                  className={`flex h-full min-h-24 flex-col justify-between gap-2 border-[3px] border-night p-3 shadow-[4px_4px_0_#14213D] transition-transform hover:-translate-y-0.5 active:translate-x-[3px] active:translate-y-[3px] active:shadow-[1px_1px_0_#14213D] ${
                    ["bg-cream", "bg-chili text-cream", "bg-olive text-cream", "bg-night text-saffron", "bg-cream"][i % 5]
                  }`}
                >
                  <span className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-widest opacity-90">
                    <PhoneIcon /> Call
                  </span>
                  <span className="font-display text-2xl leading-[0.95]">{s}</span>
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-col gap-2 font-bold sm:flex-row sm:flex-wrap sm:gap-6">
            <a href={`tel:${MARHABA.phoneTel}`} className="underline decoration-chili decoration-4 underline-offset-4">
              Reservations &amp; orders: {MARHABA.phone}
            </a>
            <a href={MARHABA.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline decoration-chili decoration-4 underline-offset-4">
              {MARHABA.websiteLabel} <ExternalIcon />
            </a>
          </div>
        </div>
      </section>

      {/* CREDITS NOTE */}
      <section className="border-b-[3px] border-night bg-olive text-cream">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-bold">
            <span className="font-display text-2xl text-saffron">Got a pass?</span> Spend your Family Pass or Single Day Pass credits here. Credits expire at {exp} on
            your day. Card, Lynk and cash always welcome.
          </p>
          <Link href="/#passes" className="poster-btn shrink-0 border-night bg-cream text-night">
            See passes
          </Link>
        </div>
      </section>

      {/* MENU */}
      <section id="menu" className="moroccan-tile-light scroll-mt-32" aria-labelledby="menu-title">
        <div className="mx-auto max-w-6xl px-4 py-14">
          <h2 id="menu-title" className="font-display text-7xl text-chili sm:text-8xl">
            The menu
          </h2>
          <p className="mt-2 max-w-2xl font-bold">
            Prices in Jamaican dollars (J$) with the US$ reference price. 1 pass credit = J$1.
          </p>
          <div className="mt-8">
            <MenuList sections={food} theme="marhaba" />
          </div>
          {drinks.length > 0 && (
            <div className="mt-12">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-display text-6xl text-night">Drinks</h3>
                <AgeNotice className="bg-night text-saffron" />
              </div>
              <div className="mt-6">
                <MenuList sections={drinks} theme="marhaba" />
              </div>
            </div>
          )}
          <p className="mt-8 text-sm font-semibold">Menu and prices may change. Ask your server about today&apos;s specials.</p>
        </div>
      </section>
    </div>
  );
}

function PhoneIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" />
    </svg>
  );
}
