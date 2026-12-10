import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { MENU_ROLES, canManageMenu, isAdmin } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { PageHead, sp } from "@/components/admin/manage/ui";
import { MenuEditor, type MenuItemRow } from "@/components/admin/manage/MenuEditor";
import { AgeNotice, ClubInnWordmark, MarhabaWordmark } from "@/components/brand";

export const dynamic = "force-dynamic";
export const metadata = { title: "Menus · Admin" };

export default async function MenusPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser(MENU_ROLES);
  const p = await searchParams;
  const all = await prisma.outlet.findMany({ orderBy: { sortOrder: "asc" } });
  const outlets = all.filter((o) => canManageMenu(user, o.id));
  if (outlets.length === 0) {
    return (
      <div>
        <PageHead title="Menus" />
        <p className="poster-card bg-white p-5 font-bold">Your login isn&apos;t linked to an outlet yet. Ask an admin to set your outlet.</p>
      </div>
    );
  }
  const wanted = sp(p.outlet);
  const outlet = outlets.find((o) => o.slug === wanted) ?? outlets[0];
  if (wanted && wanted !== outlet.slug) redirect(`/admin/menus?outlet=${outlet.slug}`);

  const [items, settings, sold] = await Promise.all([
    prisma.menuItem.findMany({ where: { outletId: outlet.id }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    getSettings(),
    prisma.orderItem.groupBy({ by: ["menuItemId"], where: { menuItem: { outletId: outlet.id } }, _count: { _all: true } }),
  ]);
  const soldMap = new Map(sold.map((s) => [s.menuItemId, s._count._all]));
  const rows: MenuItemRow[] = items.map((i) => ({
    id: i.id,
    name: i.name,
    category: i.category,
    description: i.description,
    priceJmd: i.priceJmd,
    priceUsdCents: i.priceUsdCents,
    is18Plus: i.is18Plus,
    active: i.active,
    sortOrder: i.sortOrder,
    sold: soldMap.get(i.id) ?? 0,
  }));
  const club = outlet.venue === "CLUB_INN";

  return (
    <div>
      <PageHead kicker={isAdmin(user) ? "Menus & prices · all outlets" : "Menu & prices · your outlet"} title="Menus" />
      {outlets.length > 1 && (
        <nav className="mb-4 flex flex-wrap gap-2" aria-label="Outlets">
          {outlets.map((o) => (
            <Link
              key={o.id}
              href={`/admin/menus?outlet=${o.slug}`}
              aria-current={o.id === outlet.id ? "page" : undefined}
              className={`border-[3px] border-ink px-4 py-2 font-display text-xl ${o.id === outlet.id ? (o.venue === "CLUB_INN" ? "bg-club text-magenta shadow-[4px_4px_0_#0a0a0a]" : "bg-chili text-cream shadow-[4px_4px_0_#0a0a0a]") : "bg-white"}`}
            >
              {o.name}
            </Link>
          ))}
        </nav>
      )}
      <div className={`border-[3px] border-ink ${club ? "bg-club scanlines text-white" : "moroccan-tile text-cream"}`}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-4">
            {club ? <ClubInnWordmark className="text-5xl" /> : <MarhabaWordmark className="text-5xl" />}
            {club && <span className="font-display text-2xl text-cyan">{outlet.name.replace(/^Club Inn /, "")}</span>}
          </div>
          {club && <AgeNotice className="text-acid" />}
          {!club && <p className="max-w-xs text-sm font-bold text-cream">Jamaican Centered with a Mediterranean Flair</p>}
        </div>
      </div>
      <MenuEditor key={outlet.id} outletId={outlet.id} venue={outlet.venue} items={rows} rate={settings.usdToJmdRate} canReprice={isAdmin(user)} />
    </div>
  );
}
