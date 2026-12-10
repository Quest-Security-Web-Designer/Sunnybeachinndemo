import "server-only";
import type { Settings } from "@prisma/client";
import type { PaymentProvider } from "./types";
import { wipaySim } from "./wipay-sim";
import { lynkSim } from "./lynk-sim";

/**
 * Provider registry. To go live, implement PaymentProvider against the real API
 * (e.g. wipay-live.ts / lynk-live.ts using the WIPAY_* / LYNK_* env vars) and register it here.
 * super_admin toggles which providers are offered at checkout (Settings.enabledProviders).
 */
const PROVIDERS: Record<string, PaymentProvider> = {
  wipay: wipaySim,
  lynk: lynkSim,
};

export function getProvider(id: string): PaymentProvider | null {
  return PROVIDERS[id] ?? null;
}

export function allProviders(): PaymentProvider[] {
  return Object.values(PROVIDERS);
}

export function enabledProviders(s: Settings): PaymentProvider[] {
  return allProviders().filter((p) => s.enabledProviders.includes(p.id));
}
