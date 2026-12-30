import type { Metadata } from "next";
import { Cormorant_Garamond, Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import { themeInitScript } from "@/lib/theme";
import "./globals.css";
import Providers from "./providers";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const cormorantDisplay = Cormorant_Garamond({
  variable: "--font-cormorant-display",
  subsets: ["latin"],
  weight: "600",
  display: "swap",
  preload: false,
});

// Canopy page titles (dashboard redesign PRD).
const instrumentSerif = Instrument_Serif({
  variable: "--font-instrument-serif",
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

// H3 slots (app metadata): real-time rows replace their own placeholder with one line.
// H3 row 9: export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "…" }, { media: "(prefers-color-scheme: dark)", color: "…" }] }; plus appleWebApp in metadata
// /H3 slots

export const metadata: Metadata = {
  title: "Commons | Open-source communities",
  description: "A welcoming place for open-source communities to share ideas, ask questions, and build together.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeInitScript }} /></head>
      <body className={`${geistSans.variable} ${geistMono.variable} ${cormorantDisplay.variable} ${instrumentSerif.variable} antialiased`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
