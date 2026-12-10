import { endSession, jsonError } from "@/lib/auth";
import { assertSameOrigin } from "@/lib/api";

export const dynamic = "force-dynamic";

/** The staff/admin shells post a plain HTML form here. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await endSession();
    return new Response(null, { status: 303, headers: { Location: "/staff/login" } });
  } catch (e) {
    return jsonError(e);
  }
}
