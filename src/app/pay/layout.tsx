import type { Metadata } from "next";

/** Simulated payment-provider pages: they imitate the provider, so no Sunny Beach Inn site chrome. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function PayLayout({ children }: { children: React.ReactNode }) {
  return children;
}
