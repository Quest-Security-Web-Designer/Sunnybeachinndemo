import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { availabilityRange } from "@/lib/capacity";
import { ADMIN_ROLES } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { jmDateString } from "@/lib/time";
import { PageHead } from "@/components/admin/manage/ui";
import { ManualBookingForm } from "@/components/admin/manage/ManualBookingForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "New manual booking · Admin" };

export default async function NewBookingPage() {
  await requirePageUser(ADMIN_ROLES);
  const s = await getSettings();
  const today = jmDateString();
  const avail = await availabilityRange(today, Math.min(Math.max(s.bookingWindowDays, 30), 180), s.dailyCapacity);
  return (
    <div>
      <p className="mb-2 text-sm font-bold">
        <Link href="/admin/bookings" className="underline">
          ← All bookings
        </Link>
      </p>
      <PageHead kicker="Guest lists from WhatsApp / email" title="New manual booking" />
      <ManualBookingForm
        today={today}
        prices={{ FAMILY: s.familyPassPriceJmd, DAY: s.dayPassPriceJmd, beachAdult: s.beachAdultPriceJmd, beachChild: s.beachChildPriceJmd }}
        credits={{ FAMILY: s.familyPassCredits, DAY: s.dayPassCredits }}
        capacity={s.dailyCapacity}
        remaining={Object.fromEntries(avail.map((d) => [d.date, d.remaining]))}
      />
    </div>
  );
}
