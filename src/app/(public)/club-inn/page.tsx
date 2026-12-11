import type { Metadata } from "next";
import { AgeNotice, ClubInnWordmark } from "@/components/brand";
import { WhatsAppIcon } from "@/components/public/icons";
import { loadPublicMenu } from "@/components/public/menu-data";
import { MenuList } from "@/components/public/menu-list";
import { CLUB_INN } from "@/lib/business";
import { IMAGES } from "@/lib/images";
import { getSettings } from "@/lib/settings";
import { formatHhmm } from "@/lib/time";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Club Inn bar & night club",
  description: `Club Inn at Sunny Beach Inn, Ocho Rios. ${CLUB_INN.barLine} Night club ${CLUB_INN.clubLine.toLowerCase()}. 18+.`,
};

export default async function ClubInnPage() {
  // Bar and night club are separate outlets with their own menus and prices: show both, never merged.
  const [sections, clubSections, settings] = await Promise.all([loadPublicMenu("club-inn-bar"), loadPublicMenu("club-inn-night-club"), getSettings()]);
  const exp = formatHhmm(settings.creditExpiryTime);

  return (
    <div className="bg-club text-white">
      {/* HERO */}
      <section className="scanlines relative overflow-hidden border-b-[3px] border-magenta">
        <div className="halftone-light absolute inset-0 opacity-10" aria-hidden="true" />
        <div className="relative mx-auto max-w-6xl px-4 pb-12 pt-10 md:py-20">
          <AgeNotice className="border-acid bg-acid text-club" />
          <h1 className="mt-6 text-[6.5rem] leading-[0.8] sm:text-[10rem] lg:text-[13rem]">
            <ClubInnWordmark className="flicker block" />
          </h1>
          <p className="glitch mt-4 font-display text-4xl text-white sm:text-6xl">Bar · Night club</p>
          <p className="mt-4 max-w-xl text-lg font-bold text-white/85">
            Right here at Sunny Beach Inn. Cool drinks while the sun is out, then the night club, open every night.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <a href="#bar" className="poster-btn border-cyan bg-club text-cyan shadow-[4px_4px_0_#00E5FF]">
              The bar
            </a>
            <a href="#club" className="poster-btn border-magenta bg-magenta text-white shadow-[4px_4px_0_#E8FF00]">
              The night club
            </a>
          </div>
        </div>
      </section>

      {/* BAR */}
      <section id="bar" className="scroll-mt-32 border-b-[3px] border-cyan" aria-labelledby="bar-title">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-14 md:grid-cols-2 md:items-center">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-acid">Part one</p>
            <h2 id="bar-title" className="neon-cyan mt-2 font-display text-7xl sm:text-8xl">
              The Bar
            </h2>
            <p className="mt-4 font-display text-3xl leading-[0.95] text-white">{CLUB_INN.barLine}</p>
            <p className="mt-3 font-semibold text-white/80">
              Pass credits work at the bar until {exp}. After that, pay by card, Lynk or cash.
            </p>
          </div>
          <img
            src={IMAGES.clubInnBar.src}
            alt={IMAGES.clubInnBar.alt}
            width={1200}
            height={800}
            className="block h-auto w-full -rotate-1 border-[3px] border-cyan shadow-[8px_8px_0_#FF1F8E]"
          />
        </div>
      </section>

      {/* NIGHT CLUB */}
      <section id="club" className="relative scroll-mt-32 overflow-hidden border-b-[3px] border-magenta bg-magenta text-club" aria-labelledby="club-title">
        <div className="halftone absolute inset-0 opacity-50" aria-hidden="true" />
        <div className="relative mx-auto max-w-6xl px-4 py-14">
          <p className="inline-block -rotate-2 border-[3px] border-club bg-acid px-3 py-1 font-display text-2xl">{CLUB_INN.clubLine}</p>
          <h2 id="club-title" className="mt-4 font-display text-7xl leading-[0.85] text-white [text-shadow:5px_5px_0_#0A0A0A] sm:text-9xl">
            The Night Club
          </h2>
          <p className="mt-4 max-w-2xl font-display text-4xl leading-[0.95] sm:text-5xl">{CLUB_INN.notStaying}</p>
          <div className="mt-8 grid gap-6 md:grid-cols-2">
            <div className="border-[3px] border-club bg-club p-5 text-white shadow-[6px_6px_0_#00E5FF]">
              <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-acid">Entry</p>
              <p className="mt-2 font-display text-4xl text-cyan">{CLUB_INN.entryRate}</p>
              <a href={CLUB_INN.whatsappUrl} target="_blank" rel="noopener noreferrer" className="poster-btn mt-5 w-full border-acid bg-acid text-club shadow-[4px_4px_0_#FF1F8E]">
                <WhatsAppIcon /> WhatsApp {CLUB_INN.phone}
              </a>
            </div>
            <div className="border-[3px] border-club bg-white p-5 text-club shadow-[6px_6px_0_#0A0A0A]">
              <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-magenta">Paying at night</p>
              <p className="mt-2 font-display text-3xl leading-[0.95]">Credits expire at <span className="whitespace-nowrap">{exp}</span></p>
              <p className="mt-2 font-semibold">
                Day-pass credits are for daytime. Evening club purchases are paid by card, Lynk or cash. Card and Lynk are quickest.
              </p>
              <AgeNotice className="mt-4 text-club" />
            </div>
          </div>
        </div>
      </section>

      {/* DRINKS MENU */}
      <section id="drinks" className="scanlines scroll-mt-32" aria-labelledby="drinks-title">
        <div className="mx-auto max-w-6xl px-4 py-14">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 id="drinks-title" className="glitch font-display text-7xl text-white sm:text-8xl">
              Drinks
            </h2>
            <AgeNotice className="text-acid" />
          </div>
          <p className="mt-3 max-w-2xl font-bold text-white/80">Prices in Jamaican dollars (J$) with the US$ reference price. 1 pass credit = J$1.</p>
          <h3 className="neon-cyan mt-8 font-display text-5xl">At the bar</h3>
          <div className="mt-4">
            <MenuList sections={sections} theme="club" emptyText="The drinks list is being updated. Ask the bartender." />
          </div>
          <h3 className="mt-12 font-display text-5xl text-magenta">In the night club</h3>
          <div className="mt-4">
            <MenuList sections={clubSections} theme="club" emptyText="Ask the bartender for tonight's drinks." />
          </div>
          <p className="mt-8 border-[3px] border-acid p-4 text-sm font-bold text-acid">
            18+ only. ID may be requested. Please drink responsibly and never drink and drive.
          </p>
        </div>
      </section>
    </div>
  );
}
