import Link from "next/link";
import { INN, MARHABA } from "@/lib/business";
import { WhatsAppIcon } from "./icons";

/** Footer with ALL inn contacts. */
export function PublicFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="no-print border-t-[3px] border-ink bg-ink text-sand">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 md:grid-cols-3">
        <div>
          <p className="font-display text-4xl text-sun">SUNNY BEACH INN</p>
          <p className="mt-2 text-sm font-bold text-turquoise">{INN.tagline}</p>
          <address className="mt-4 text-sm not-italic leading-relaxed">
            {INN.address}
            <br />
            <span className="text-sand/70">{INN.locationNote}</span>
          </address>
        </div>
        <div>
          <h2 className="font-display text-2xl text-sun">Get in touch</h2>
          <ul className="mt-3 space-y-2 text-sm font-bold">
            <li>
              <a href={INN.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 hover:text-sun">
                <WhatsAppIcon className="h-5 w-5 text-turquoise" /> WhatsApp {INN.phone}
              </a>
            </li>
            <li>
              <a href={`tel:${INN.phoneE164}`} className="hover:text-sun">
                Call {INN.phone}
              </a>
            </li>
            <li>
              <a href={`mailto:${INN.email}`} className="break-all hover:text-sun">
                {INN.email}
              </a>
            </li>
            <li>
              <a href={INN.instagramUrl} target="_blank" rel="noopener noreferrer" className="hover:text-sun">
                Instagram {INN.instagram}
              </a>
            </li>
            <li>
              <a href={INN.website} target="_blank" rel="noopener noreferrer" className="hover:text-sun">
                {INN.websiteLabel}
              </a>
            </li>
          </ul>
        </div>
        <div>
          <h2 className="font-display text-2xl text-sun">On site</h2>
          <ul className="mt-3 space-y-2 text-sm font-bold">
            <li>
              <Link href="/#passes" className="hover:text-sun">Day passes &amp; Beach Entry</Link>
            </li>
            <li>
              <Link href="/marhaba" className="hover:text-sun">Marhaba restaurant</Link> ·{" "}
              <a href={`tel:${MARHABA.phoneTel}`} className="hover:text-sun">{MARHABA.phone}</a>
            </li>
            <li>
              <Link href="/club-inn" className="hover:text-sun">Club Inn bar &amp; night club</Link>
            </li>
            <li>
              <a href={INN.roomsBookingUrl} target="_blank" rel="noopener noreferrer" className="hover:text-sun">Book a room at {INN.websiteLabel}</a>
            </li>
          </ul>
        </div>
      </div>
      <div className="border-t-2 border-sand/20">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-sand/70">
          <p>© {year} {INN.name} · Ocho Rios, Jamaica</p>
          <Link href="/staff/login" className="font-bold uppercase tracking-wider hover:text-sun">
            Staff
          </Link>
        </div>
      </div>
    </footer>
  );
}
