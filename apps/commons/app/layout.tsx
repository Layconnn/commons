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
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f3f3ef" }, { media: "(prefers-color-scheme: dark)", color: "#0c110e" }] };
// /H3 slots

export const metadata: Metadata = {
  title: "Commons | Open-source communities",
  description: "A welcoming place for open-source communities to share ideas, ask questions, and build together.",
  // Installed on iPhone and iPad (real time FRD, FR-56).
  appleWebApp: { capable: true, title: "Commons", statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeInitScript }} /></head>
      <body className={`${besley.variable} ${libreFranklin.variable} ${courierPrime.variable} antialiased`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
