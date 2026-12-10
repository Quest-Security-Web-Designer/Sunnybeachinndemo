import "server-only";
import { prisma } from "@/lib/db";

export type PublicMenuItem = {
  id: string;
  name: string;
  description: string | null;
  priceJmd: number;
  priceUsdCents: number | null;
  is18Plus: boolean;
};
export type PublicMenuSection = { category: string; items: PublicMenuItem[]; hasAlcohol: boolean };

/** Active menu items for one outlet, grouped by category (categories ordered by their first item's sortOrder). */
export async function loadPublicMenu(outletSlug: string): Promise<PublicMenuSection[]> {
  const items = await prisma.menuItem.findMany({
    where: { active: true, outlet: { slug: outletSlug, active: true } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, category: true, description: true, priceJmd: true, priceUsdCents: true, is18Plus: true },
  });
  const sections = new Map<string, PublicMenuSection>();
  for (const { category, ...item } of items) {
    const key = category.trim() || "Menu";
    let s = sections.get(key);
    if (!s) {
      s = { category: key, items: [], hasAlcohol: false };
      sections.set(key, s);
    }
    s.items.push(item);
    if (item.is18Plus) s.hasAlcohol = true;
  }
  return [...sections.values()];
}
