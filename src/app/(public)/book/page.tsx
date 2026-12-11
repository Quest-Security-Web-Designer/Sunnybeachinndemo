import type { Metadata } from "next";
import type { PassType } from "@prisma/client";
import { availabilityRange } from "@/lib/capacity";
import { FAMILY_MAX_PEOPLE, BEACH_MAX_PER_BOOKING, PASS_NAMES, PASS_TYPES, passFromSlug, passIncludes } from "@/lib/passes";
import { enabledProviders } from "@/lib/payments/registry";
import { getSettings } from "@/lib/settings";
import { todayCreditsExpired } from "@/lib/bookings";
import { addDays, formatHhmm, isDateString, jmDateString } from "@/lib/time";
import { BookingWizard, type WizardConfig } from "@/components/checkout/booking-wizard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Book a pass" };

export default async function BookPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const passParam = typeof sp.pass === "string" ? sp.pass : null;
  const settings = await getSettings();
  const today = jmDateString();
  const initialDays = await availabilityRange(today, 62, settings.dailyCapacity);

  const config: WizardConfig = {
    today,
    lastBookable: addDays(today, settings.bookingWindowDays),
    bookingWindowDays: settings.bookingWindowDays,
    expiry: formatHhmm(settings.creditExpiryTime),
    holdMinutes: settings.holdMinutes,
    todayCreditsExpired: todayCreditsExpired(settings.creditExpiryTime),
    familyMax: FAMILY_MAX_PEOPLE,
    beachMax: BEACH_MAX_PER_BOOKING,
    passes: PASS_TYPES.map((t: PassType) => ({
      type: t,
      name: PASS_NAMES[t],
      includes: passIncludes(t, settings),
      price: t === "FAMILY" ? settings.familyPassPriceJmd : t === "DAY" ? settings.dayPassPriceJmd : settings.beachAdultPriceJmd,
      childPrice: t === "BEACH" ? settings.beachChildPriceJmd : 0,
      credits: t === "FAMILY" ? settings.familyPassCredits : t === "DAY" ? settings.dayPassCredits : 0,
    })),
    providers: enabledProviders(settings).map((p) => p.id),
    initialAvailability: initialDays.map((d) => ({ date: d.date, remaining: d.remaining, full: d.full })),
  };

  return (
    <div className="sunburst-dark min-h-full bg-sun">
      <BookingWizard config={config} initialPass={passFromSlug(passParam)} initialDate={typeof sp.date === "string" && isDateString(sp.date) ? sp.date : null} />
    </div>
  );
}
