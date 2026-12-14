import "./globals.css";
import type { Metadata, Viewport } from "next";

/** Absolute base for Open Graph image URLs: from configuration only (same order as the email links). */
function siteBase(): URL | undefined {
  const env = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
  if (env && /^https?:\/\//.test(env)) return new URL(env);
  const host = process.env.CANONICAL_HOST?.trim() || process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return host && /^[a-z0-9.-]+$/i.test(host) ? new URL(`https://${host.toLowerCase()}`) : undefined;
}

export const metadata: Metadata = {
  metadataBase: siteBase(),
  title: { default: "Beach passes | Sunny Beach Inn", template: "%s | Sunny Beach Inn" },
  description: "Book a beach pass at Sunny Beach Inn, Cutlass Bay, Ocho Rios, Jamaica.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#123B4A" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-JM">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Serif+Display:ital@0;1&family=Instrument+Sans:wght@400..700&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
