import type { MetadataRoute } from "next";

import { BRAND } from "@/components/brand/paths";

// The web app manifest (real time FRD, FR-56): what browsers check before
// offering to install Commons. Installed, it opens to Home (/workspace).
// The icons are drawn by scripts/make-icons.mjs.

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/workspace",
    name: "Commons",
    short_name: "Commons",
    description: "Your team's decisions, the reasons behind them and the conversations they came from.",
    start_url: "/workspace",
    scope: "/",
    display: "standalone",
    background_color: BRAND.paper,
    theme_color: BRAND.forest,
    categories: ["productivity", "business"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icons/badge-96.png", sizes: "96x96", type: "image/png", purpose: "monochrome" },
    ],
  };
}
