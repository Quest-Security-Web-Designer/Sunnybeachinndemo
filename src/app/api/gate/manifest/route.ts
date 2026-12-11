import { requireUser } from "@/lib/auth";
import { route } from "@/lib/api";
import { buildGateManifest } from "@/lib/gate";
import { GATE_ROLES } from "@/lib/roles";

export const dynamic = "force-dynamic";

/**
 * Signed offline manifest of today's valid codes (sha256 hashes only, never raw tokens).
 * The tablet verifies the Ed25519 signature against the public key pinned in the gate page.
 */
export const GET = route(async () => {
  await requireUser(GATE_ROLES);
  const { body, signature, publicKey, issuedStamp } = await buildGateManifest();
  return Response.json({ body, signature, publicKey, issuedStamp }, { headers: { "cache-control": "no-store, private" } });
});
