import type { Metadata, Viewport } from "next";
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
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#F7F7F2" }, { media: "(prefers-color-scheme: dark)", color: "#0F1B13" }] };
// /H3 slots

// Every claim here matches shipped code: a decision comes back on its revisit
// date. Commons doesn't watch facts yet, so nothing here says it does.
// Pages write their whole title, "About | Commons", so there is no template.
const siteUrl = process.env.NEXT_PUBLIC_APP_URL;
export const metadata: Metadata = {
  // Without it, Next.js uses the Vercel address, or localhost.
  ...(siteUrl ? { metadataBase: new URL(siteUrl) } : {}),
  applicationName: "Commons",
  title: "Commons: decisions that know when they stop being right",
  description: "Commons keeps the reasons behind your team's decisions. It brings each one back on the day you choose to look again.",
  // Each page's own title and description fill in the rest; the picture is app/opengraph-image.tsx.
  openGraph: { type: "website", siteName: "Commons" },
  twitter: { card: "summary_large_image" },
  // Installed on iPhone and iPad (real time FRD, FR-56).
  appleWebApp: { capable: true, title: "Commons", statusBarStyle: "default" },
  // Next.js links app/icon.svg by itself only when no icons are set here.
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml", sizes: "any" }], apple: "/icons/apple-touch-icon.png" },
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
