import type { Metadata, Viewport } from "next";
// Fonts are bundled from npm (@fontsource) so builds never depend on reaching Google Fonts.
import "@fontsource/anton/latin-400.css";
import "@fontsource/archivo/latin-400.css";
import "@fontsource/archivo/latin-500.css";
import "@fontsource/archivo/latin-700.css";
import "@fontsource/archivo/latin-800.css";
import "@fontsource/archivo/latin-900.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Sunny Beach Inn · Sunny Days, Irie Nights At Sunny Beach", template: "%s · Sunny Beach Inn" },
  description: "Beachfront inn at Cutlass Bay, Ocho Rios, Jamaica. Day passes, beach entry, Marhaba restaurant and Club Inn bar & night club.",
};

export const viewport: Viewport = { themeColor: "#FFC72C", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-JM">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
