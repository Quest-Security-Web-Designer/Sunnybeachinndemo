import Link from "next/link";
import { AgeNotice, ClubInnWordmark } from "@/components/brand";
import { ArrowIcon, ExternalIcon, WhatsAppIcon } from "@/components/public/icons";
import { PassCards } from "@/components/public/pass-cards";
import { CLUB_INN, INN, MARHABA, NEARBY, whatsappLink } from "@/lib/business";
import { IMAGES } from "@/lib/images";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const AMENITY_IMAGE = {
  beach: IMAGES.beachPier,
  pier: IMAGES.pier,
  terrace: IMAGES.terrace,
  lounge: IMAGES.lobby,
  games: IMAGES.gamesRoom,
  tennis: IMAGES.tennis,
} as const;

const AMENITY_BG = ["bg-turquoise", "bg-sun", "bg-coral", "bg-white", "bg-sun", "bg-turquoise"];

export default async function HomePage() {
  const settings = await getSettings();
  return (
    <>
      {/* HERO */}
      <section className="relative overflow-hidden border-b-[3px] border-ink bg-sun">
        <div className="sunburst absolute inset-0" aria-hidden="true" />
        <div className="halftone absolute inset-x-0 bottom-0 h-1/2 opacity-60" aria-hidden="true" />
        <div className="relative mx-auto grid max-w-6xl gap-8 px-4 pb-12 pt-8 md:grid-cols-[1.15fr_1fr] md:items-center md:pb-20 md:pt-16">
          <div>
            <p className="inline-block -rotate-2 border-[3px] border-ink bg-ink px-3 py-1 text-xs font-extrabold uppercase tracking-[0.2em] text-sun">
              Cutlass Bay · Ocho Rios · Jamaica
            </p>
            <h1 className="mt-5 font-display text-[3.6rem] leading-[0.9] text-ink sm:text-8xl lg:text-[6.4rem]">
              <span className="block">Sunny Days,</span>
              <span className="block leading-[0.95] text-coral [text-shadow:4px_4px_0_#0a0a0a]">Irie Nights</span>
              <span className="mt-4 block sm:mt-5">
                <span className="inline-block whitespace-nowrap bg-ink px-3 pb-1 pt-2 text-[0.62em] leading-none text-sun">At Sunny Beach</span>
              </span>
            </h1>
            <p className="mt-7 max-w-md text-lg font-bold leading-snug">
              A laid-back beachfront inn with a private beach, a pier into the bay, Marhaba restaurant and Club Inn. Grab a pass for the day.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <Link href="#passes" className="poster-btn bg-coral text-white">
                See the passes <ArrowIcon />
              </Link>
              <a href={INN.whatsappUrl} target="_blank" rel="noopener noreferrer" className="poster-btn bg-white text-ink">
                <WhatsAppIcon /> WhatsApp us
              </a>
            </div>
          </div>
          <figure className="relative mx-auto w-full max-w-lg">
            <div className="poster-card rotate-2 bg-white p-2 sm:p-3">
              <img src={IMAGES.beachPier.src} alt={IMAGES.beachPier.alt} width={1200} height={800} className="block h-auto w-full border-[3px] border-ink" />
              <figcaption className="px-1 pt-2 font-display text-xl">The beach &amp; the pier</figcaption>
            </div>
            <span className="absolute -left-3 -top-4 -rotate-12 border-[3px] border-ink bg-turquoise px-3 py-1 font-display text-2xl shadow-[4px_4px_0_#0a0a0a]">
              Private beach!
            </span>
          </figure>
        </div>
      </section>

      {/* TICKER */}
      <div className="overflow-hidden border-b-[3px] border-ink bg-coral py-2 text-white" aria-hidden="true">
        <p className="whitespace-nowrap font-display text-2xl tracking-wide">
          {Array.from({ length: 3 })
            .map(() => "Private beach ★ The pier ★ Waterfront terrace ★ Games room ★ Red-clay tennis ★ Marhaba ★ Club Inn ★ ")
            .join("")}
        </p>
      </div>

      {/* PASSES */}
      <section id="passes" className="relative scroll-mt-32 overflow-hidden border-b-[3px] border-ink bg-turquoise">
        <div className="halftone absolute inset-0 opacity-40" aria-hidden="true" />
        <div className="relative mx-auto max-w-6xl px-4 py-14">
          <SectionHead kicker="Day passes" title="Pick your pass" sub="Choose a date, pay online with Lynk or card, and get your QR code by email. Show it at the gate." />
          <div className="mt-12">
            <PassCards settings={settings} />
          </div>
        </div>
      </section>

      {/* THE INN */}
      <section id="inn" className="scroll-mt-32 border-b-[3px] border-ink bg-sand">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:py-14">
          <SectionHead kicker="The Inn" title="Beachfront at Cutlass Bay" sub={`${INN.locationNote}. Lie back on the sand, walk the pier, rally on the red clay.`} />
          <ul className="mt-8 grid grid-cols-2 gap-3 sm:mt-10 sm:gap-6 lg:grid-cols-3">
            {INN.amenities.map((a, i) => {
              const img = AMENITY_IMAGE[a.key];
              return (
                <li key={a.key} className={`poster-card flex flex-col ${AMENITY_BG[i % AMENITY_BG.length]}`}>
                  <img src={img.src} alt={img.alt} width={1200} height={800} loading="lazy" className="block aspect-square w-full border-b-[3px] border-ink object-cover sm:aspect-[3/2]" />
                  <div className="p-2.5 sm:p-4">
                    <h3 className="font-display text-xl leading-none sm:text-3xl">{a.title}</h3>
                    <p className="mt-1 hidden font-semibold sm:block">{a.text}</p>
                  </div>
                </li>
              );
            })}
          </ul>

        </div>
      </section>

      {/* MARHABA TEASER */}
      <section className="moroccan-tile border-b-[3px] border-ink text-cream" aria-labelledby="marhaba-teaser">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-14 md:grid-cols-2 md:items-center">
          <div className="border-[3px] border-saffron bg-night/95 p-6 shadow-[8px_8px_0_#C8361A]">
            <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-saffron">On-site restaurant · مرحبا</p>
            <h2 id="marhaba-teaser" className="mt-2 font-display text-7xl text-saffron sm:text-8xl">
              Marhaba
            </h2>
            <p className="mt-2 font-display text-2xl text-cream">{MARHABA.tagline}</p>
            <p className="mt-3 font-semibold text-cream/90">{MARHABA.meaning} Hummus, falafel, shawarma, pizza, Blue Mountain coffee. Spend your pass credits here.</p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <Link href="/marhaba" className="poster-btn bg-saffron text-night">
                See the menu <ArrowIcon />
              </Link>
              <a href={`tel:${MARHABA.phoneTel}`} className="poster-btn bg-chili text-cream">
                Call {MARHABA.phone}
              </a>
            </div>
          </div>
          <img src={IMAGES.marhabaDining.src} alt={IMAGES.marhabaDining.alt} width={1200} height={800} loading="lazy" className="block h-auto w-full -rotate-1 border-[3px] border-saffron shadow-[8px_8px_0_#6B7F3A]" />
        </div>
      </section>

      {/* CLUB INN TEASER */}
      <section className="scanlines border-b-[3px] border-ink bg-club text-white" aria-labelledby="club-teaser">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-14 md:grid-cols-2 md:items-center">
          <img src={IMAGES.clubInnBar.src} alt={IMAGES.clubInnBar.alt} width={1200} height={800} loading="lazy" className="order-2 block h-auto w-full rotate-1 border-[3px] border-cyan shadow-[8px_8px_0_#FF1F8E] md:order-1" />
          <div className="order-1 md:order-2">
            <AgeNotice className="text-acid" />
            <h2 id="club-teaser" className="mt-4 text-7xl sm:text-8xl">
              <ClubInnWordmark className="flicker" />
            </h2>
            <p className="mt-3 font-display text-3xl text-cyan">Bar by day. Club every night.</p>
            <p className="mt-2 font-semibold text-white/85">
              {CLUB_INN.barLine} Then the night club is {CLUB_INN.clubLine.toLowerCase()}. {CLUB_INN.notStaying}
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <Link href="/club-inn" className="poster-btn border-magenta bg-magenta text-white shadow-[4px_4px_0_#00E5FF]">
                Enter Club Inn <ArrowIcon />
              </Link>
              <a href={CLUB_INN.whatsappUrl} target="_blank" rel="noopener noreferrer" className="poster-btn border-cyan bg-club text-cyan shadow-[4px_4px_0_#E8FF00]">
                <WhatsAppIcon /> Tonight&apos;s rate
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* ROOMS */}
      <section id="rooms" className="scroll-mt-32 border-b-[3px] border-ink bg-sand">
        <div className="mx-auto max-w-6xl px-4 py-14">
          <div className="poster-card grid overflow-hidden bg-teal text-white md:grid-cols-[1fr_auto]">
            <div className="halftone-light p-6 md:p-8">
              <p className="text-xs font-extrabold uppercase tracking-[0.25em] text-sun">Stay the night</p>
              <h2 className="mt-2 font-display text-5xl md:text-6xl">Ocean-view rooms</h2>
              <p className="mt-3 max-w-xl text-lg font-bold">Single and Double rooms looking out over the bay, with A/C and Wi-Fi.</p>
              <dl className="mt-5 flex flex-wrap gap-3">
                <div className="border-[3px] border-ink bg-sun px-3 py-2 text-ink">
                  <dt className="text-xs font-extrabold uppercase tracking-wider">Check-in</dt>
                  <dd className="font-display text-3xl">{INN.checkIn}</dd>
                </div>
                <div className="border-[3px] border-ink bg-white px-3 py-2 text-ink">
                  <dt className="text-xs font-extrabold uppercase tracking-wider">Check-out</dt>
                  <dd className="font-display text-3xl">{INN.checkOut}</dd>
                </div>
              </dl>
            </div>
            <div className="flex items-center border-t-[3px] border-ink bg-teal p-6 md:border-l-[3px] md:border-t-0 md:p-8">
              <a href={INN.roomsBookingUrl} target="_blank" rel="noopener noreferrer" className="poster-btn w-full bg-white text-ink md:w-auto">
                Book a room <ExternalIcon />
              </a>
            </div>
          </div>
          <p className="mt-3 text-sm font-semibold">Room stays are booked on {INN.websiteLabel}. Day passes are booked right here.</p>
        </div>
      </section>

      {/* NEARBY */}
      <section id="nearby" className="scroll-mt-32 border-b-[3px] border-ink bg-sand">
        <div className="mx-auto max-w-6xl px-4 py-14">
          <SectionHead kicker="Around Ocho Rios" title="What's nearby" sub="Close to town, close to the falls, close to the airport." />
          <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {NEARBY.map((n, i) => (
              <li key={n.name} className="poster-card flex items-center gap-4 bg-white p-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center border-[3px] border-ink bg-sun font-display text-2xl">{i + 1}</span>
                <span>
                  <span className="block text-lg font-extrabold leading-tight">{n.name}</span>
                  {n.distance && <span className="text-sm font-bold uppercase tracking-wider text-teal">{n.distance}</span>}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* CONTACT */}
      <section id="contact" className="relative scroll-mt-32 overflow-hidden bg-coral">
        <div className="sunburst absolute inset-0" aria-hidden="true" />
        <div className="relative mx-auto max-w-6xl px-4 py-14">
          <SectionHead kicker="Holla at us" title="Questions? WhatsApp us" sub="Group bookings, tonight's Club Inn rate, directions. We'll reply on WhatsApp." light />
          <a
            href={whatsappLink("Hi Sunny Beach Inn! I have a question.")}
            target="_blank"
            rel="noopener noreferrer"
            className="poster-btn mt-8 w-full bg-sun py-5 text-3xl text-ink sm:w-auto sm:text-4xl"
          >
            <WhatsAppIcon className="h-9 w-9" /> {INN.phone}
          </a>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <ContactCard label="Call" value={INN.phone} href={`tel:${INN.phoneE164}`} />
            <ContactCard label="Email" value={INN.email} href={`mailto:${INN.email}`} />
            <ContactCard label="Instagram" value={INN.instagram} href={INN.instagramUrl} external />
            <ContactCard label="Website" value={INN.websiteLabel} href={INN.website} external />
          </div>
          <address className="poster-card mt-6 bg-white p-4 not-italic">
            <span className="block text-xs font-extrabold uppercase tracking-[0.2em] text-coral">Find us</span>
            <span className="block text-lg font-extrabold">{INN.address}</span>
            <span className="block text-sm font-semibold">{INN.locationNote}</span>
          </address>
        </div>
      </section>
    </>
  );
}

function SectionHead({ kicker, title, sub, light = false }: { kicker: string; title: string; sub?: string; light?: boolean }) {
  return (
    <div>
      <p className={`inline-block -rotate-1 border-[3px] border-ink px-2 py-0.5 text-xs font-extrabold uppercase tracking-[0.2em] ${light ? "bg-white text-ink" : "bg-ink text-sun"}`}>
        {kicker}
      </p>
      <h2 className={`mt-3 font-display text-6xl leading-[0.88] sm:text-7xl lg:text-8xl ${light ? "text-white [text-shadow:4px_4px_0_#0a0a0a]" : "text-ink"}`}>{title}</h2>
      {sub && <p className={`mt-4 max-w-2xl text-lg font-bold ${light ? "text-white" : ""}`}>{sub}</p>}
    </div>
  );
}

function ContactCard({ label, value, href, external = false }: { label: string; value: string; href: string; external?: boolean }) {
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className="poster-card block bg-white p-4 transition-transform hover:-translate-y-0.5"
    >
      <span className="block text-xs font-extrabold uppercase tracking-[0.2em] text-coral">{label}</span>
      <span className="block break-all text-lg font-extrabold leading-tight">{value}</span>
    </a>
  );
}
