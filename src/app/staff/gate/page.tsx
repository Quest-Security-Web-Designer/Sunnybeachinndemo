import type { Metadata } from "next";
import { requirePageUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { manifestPublicKey } from "@/lib/gate";
import { GATE_ROLES } from "@/lib/roles";
import { GateApp } from "./GateApp";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Gate" };

export default async function GatePage() {
  const user = await requirePageUser(GATE_ROLES);
  return <GateApp staffName={user.name} staffId={user.id} manifestKey={manifestPublicKey()} demoMode={env.demoMode} />;
}
