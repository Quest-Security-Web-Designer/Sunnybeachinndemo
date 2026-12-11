import "./globals.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "Beach passes | Sunny Beach Inn",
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
