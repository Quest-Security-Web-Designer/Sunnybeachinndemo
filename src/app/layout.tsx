import type { Metadata, Viewport } from "next";
import { Anton, Archivo } from "next/font/google";
import "./globals.css";

const anton = Anton({ weight: "400", subsets: ["latin"], variable: "--font-anton", display: "swap" });
const archivo = Archivo({ subsets: ["latin"], variable: "--font-archivo", display: "swap", weight: ["400", "500", "700", "800", "900"] });

export const metadata: Metadata = {
  title: { default: "Sunny Beach Inn · Sunny Days, Irie Nights At Sunny Beach", template: "%s · Sunny Beach Inn" },
  description: "Beachfront inn at Cutlass Bay, Ocho Rios, Jamaica. Day passes, beach entry, Marhaba restaurant and Club Inn bar & night club.",
};

export const viewport: Viewport = { themeColor: "#FFC72C", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-JM" className={`${anton.variable} ${archivo.variable}`}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
