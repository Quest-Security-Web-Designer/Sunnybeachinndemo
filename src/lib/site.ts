import { headers } from "next/headers";

// Public base URL for links that leave the app (Stripe return URLs, etc.).
// PUBLIC_BASE_URL wins (e.g. https://passes.thesunnybeachinn.com); otherwise use the request host.
export async function siteUrl(): Promise<string> {
  const env = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
  if (env) return env;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
