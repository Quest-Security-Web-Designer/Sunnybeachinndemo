import { formatJmd } from "./money";

/**
 * Value framing for credit passes, derived from live settings (never hard-coded):
 * "Your full J$12,000 comes back as credits…" when credits cover the price, otherwise the partial amount.
 * Pure + client-safe (used by the server pass cards and the client booking wizard).
 */
export function creditValueLine(price: number, credits: number): string | null {
  if (credits <= 0) return null;
  return credits >= price
    ? `Your full ${formatJmd(price)} comes back as credits to spend at Marhaba & Club Inn`
    : `${formatJmd(credits)} of your ${formatJmd(price)} comes back as credits to spend at Marhaba & Club Inn`;
}
