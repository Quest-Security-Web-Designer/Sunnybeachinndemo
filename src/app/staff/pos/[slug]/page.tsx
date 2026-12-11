import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";
import { POS_ROLES, canUseOutlet, topUpRoleLimit } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { formatHhmm } from "@/lib/time";
import { TOP_UP_MAX } from "@/lib/sales";
import { posMenu } from "@/app/api/pos/_lib";
import { PosApp } from "@/components/pos/PosApp";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `POS · ${slug.replace(/-/g, " ")}` };
}

export default async function PosPage({ params }: { params: Promise<{ slug: string }> }) {
  const user = await requirePageUser(POS_ROLES);
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) notFound();
  const outlet = await prisma.outlet.findUnique({ where: { slug } });
  if (!outlet || !outlet.active) notFound();
  // Outlet staff and managers can only open their own outlet's till; admins any.
  if (!canUseOutlet(user, outlet.id)) redirect("/staff?denied=1");

  const [menu, settings] = await Promise.all([posMenu(outlet.id), getSettings()]);
  // DEMO placeholder for the outlet's printed Lynk merchant QR (the customer scans it with the Lynk app).
  const lynkQrSvg = await QRCode.toString(`lynk://merchant/SunnyBeachInn-${outlet.slug}?demo=1`, { type: "svg", margin: 1, errorCorrectionLevel: "M" });

  return (
    <PosApp
      outlet={{ id: outlet.id, slug: outlet.slug, name: outlet.name, venue: outlet.venue, kind: outlet.kind }}
      staffName={user.name}
      initialMenu={menu}
      expiryLabel={formatHhmm(settings.creditExpiryTime)}
      topUpMax={Math.min(TOP_UP_MAX, topUpRoleLimit(user) ?? TOP_UP_MAX)}
      topUpManagerAbove={topUpRoleLimit(user)}
      lynkQrSvg={lynkQrSvg}
    />
  );
}
