import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { allProviders } from "@/lib/payments/registry";
import { getSettings } from "@/lib/settings";
import { formatJmDateTime } from "@/lib/time";
import { PageHead } from "@/components/admin/manage/ui";
import { SettingsForm } from "@/components/admin/manage/SettingsForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings · Admin" };

export default async function SettingsPage() {
  await requirePageUser(["super_admin"]);
  const s = await getSettings();
  const by = s.updatedById ? await prisma.user.findUnique({ where: { id: s.updatedById }, select: { name: true } }) : null;
  return (
    <div>
      <PageHead kicker="Super admin only" title="Settings">
        <p className="text-sm font-bold">
          Last changed {formatJmDateTime(s.updatedAt)}
          {by ? ` by ${by.name}` : ""}
        </p>
      </PageHead>
      <SettingsForm
        initial={{
          familyPassPriceJmd: s.familyPassPriceJmd,
          familyPassCredits: s.familyPassCredits,
          dayPassPriceJmd: s.dayPassPriceJmd,
          dayPassCredits: s.dayPassCredits,
          beachAdultPriceJmd: s.beachAdultPriceJmd,
          beachChildPriceJmd: s.beachChildPriceJmd,
          dailyCapacity: s.dailyCapacity,
          creditExpiryTime: s.creditExpiryTime,
          usdToJmdRate: s.usdToJmdRate,
          enabledProviders: s.enabledProviders,
          holdMinutes: s.holdMinutes,
          bookingWindowDays: s.bookingWindowDays,
        }}
        providers={allProviders().map((p) => ({ id: p.id, label: p.label, simulated: p.simulated }))}
      />
    </div>
  );
}
