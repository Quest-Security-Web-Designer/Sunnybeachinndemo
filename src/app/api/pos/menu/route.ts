import { requireUser, HttpError } from "@/lib/auth";
import { route } from "@/lib/api";
import { POS_ROLES } from "@/lib/roles";
import { posMenu, posOutlet } from "../_lib";

export const dynamic = "force-dynamic";

/** GET /api/pos/menu?outlet=<slug> — the outlet's active menu items (reloaded after menu changes). */
export const GET = route(async (req: Request) => {
  const staff = await requireUser(POS_ROLES);
  const slug = new URL(req.url).searchParams.get("outlet") ?? "";
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) throw new HttpError(400, "Unknown outlet.");
  const outlet = await posOutlet(staff, { slug });
  return Response.json({ items: await posMenu(outlet.id) }, { headers: { "cache-control": "no-store" } });
});
