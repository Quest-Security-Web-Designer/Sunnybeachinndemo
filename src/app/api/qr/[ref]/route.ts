import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { qrUrl } from "@/lib/tokens";
import { limitOrThrow, reqIp, safeKeyEq } from "@/components/checkout/server";
import { route } from "@/lib/api";

export const dynamic = "force-dynamic";

/** GET /api/qr/[ref]?k=viewKey — download the booking QR as PNG. Guarded by the viewKey. */
export const GET = route(async (req: Request, ctx: { params: Promise<{ ref: string }> }) => {
  await limitOrThrow(`qr:${reqIp(req)}`, 60, 60);
  const { ref } = await ctx.params;
  const k = new URL(req.url).searchParams.get("k");
  const booking = await prisma.booking.findUnique({ where: { ref }, include: { account: true } });
  if (!booking || !safeKeyEq(booking.viewKey, k) || !booking.account || booking.status !== "confirmed") {
    return new Response("Not found", { status: 404 });
  }
  const png = await QRCode.toBuffer(qrUrl(booking.account.token), { width: 720, margin: 2, errorCorrectionLevel: "M", color: { dark: "#0A0A0A", light: "#FFFFFF" } });
  return new Response(new Uint8Array(png), {
    headers: {
      "content-type": "image/png",
      "content-disposition": `attachment; filename="sunny-beach-inn-${booking.ref}.png"`,
      "cache-control": "private, no-store",
    },
  });
});
