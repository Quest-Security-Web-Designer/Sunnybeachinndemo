import { requireUser } from "@/lib/auth";
import { route } from "@/lib/api";
import { HttpError } from "@/lib/auth";
import { POS_ROLES } from "@/lib/roles";
import { posOutlet, posSummary } from "../_lib";

export const dynamic = "force-dynamic";

/** GET /api/pos/summary?outlet=<slug> — today's sales and top-ups at this outlet. */
export const GET = route(async (req: Request) => {
  const staff = await requireUser(POS_ROLES);
  const slug = new URL(req.url).searchParams.get("outlet") ?? "";
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) throw new HttpError(400, "Unknown outlet.");
  const outlet = await posOutlet(staff, { slug });
  return Response.json(await posSummary(outlet.id, staff.id), { headers: { "cache-control": "no-store" } });
});
