import "server-only";
import type { Settings } from "@prisma/client";
import { env } from "../env";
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

/**
 * SIMULATED providers approve payments for free, so they only exist in DEMO_MODE. With DEMO_MODE=false a
 * simulated provider is "not configured": checkout refuses it and its callbacks/webhooks are ignored.
 */
export function providerUsable(p: PaymentProvider): boolean {
  return !p.simulated || env.demoMode;
}

export function getProvider(id: string): PaymentProvider | null {
  const p = PROVIDERS[id];
  return p && providerUsable(p) ? p : null;
}

/** A known provider id that has no usable (real) implementation in this deployment. */
export function providerNotConfigured(id: string): boolean {
  const p = PROVIDERS[id];
  return !!p && !providerUsable(p);
}

export function allProviders(): PaymentProvider[] {
  return Object.values(PROVIDERS).filter(providerUsable);
}

export function enabledProviders(s: Settings): PaymentProvider[] {
  return allProviders().filter((p) => s.enabledProviders.includes(p.id));
}
