import type { Metadata, Viewport } from "next";
import { Besley, Courier_Prime, Libre_Franklin } from "next/font/google";
import { themeInitScript } from "@/lib/theme";
import "./globals.css";
import Providers from "./providers";

// Arch redesign TDD, "Fonts": titles, everything else, code. `subsets` only
// chooses what is preloaded, two files at most (NFR-5); the other alphabets,
// Latin Extended among them, are in the CSS and load when a page uses them.
const besley = Besley({
  variable: "--font-besley",
  subsets: ["latin"],
  display: "swap",
});

const libreFranklin = Libre_Franklin({
  variable: "--font-libre-franklin",
  subsets: ["latin"],
  display: "swap",
});

const courierPrime = Courier_Prime({
  variable: "--font-courier-prime",
  subsets: ["latin"],
  weight: ["400", "700"],
  display: "swap",
  preload: false,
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
  title: "Commons: decisions that come back when it is time to look again",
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
    <html lang="en" className={`${besley.variable} ${libreFranklin.variable} ${courierPrime.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeInitScript }} /></head>
      <body className="antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
