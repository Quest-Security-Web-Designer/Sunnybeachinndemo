import { processLynkWebhook } from "@/components/checkout/server";

export const dynamic = "force-dynamic";

/** POST /api/payments/lynk/webhook — Lynk's signed server-to-server notification (x-lynk-signature). */
export async function POST(req: Request) {
  try {
    const r = await processLynkWebhook(req);
    if (!r) return Response.json({ error: "Invalid signature or unknown payment." }, { status: 401 });
    return Response.json({ ok: true, bookingStatus: r.bookingStatus });
  } catch (e) {
    console.error("Lynk webhook failed", e);
    return Response.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}
