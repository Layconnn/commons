import type { MetadataRoute } from "next";

// The web app manifest (real time FRD, FR-56): what browsers check before
// offering to install Commons. Installed, it opens to Home (/workspace).
// Colours follow the forest sidebar and the light canvas.
const APP_THEME = { light: "#f3f3ef", dark: "#0c110e", brand: "#13231a" } as const;

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/workspace",
    name: "Commons",
    short_name: "Commons",
    description: "Discussions, decisions and conversations for your team, in one place.",
    start_url: "/workspace",
    scope: "/",
    display: "standalone",
    background_color: APP_THEME.light,
    theme_color: APP_THEME.brand,
    categories: ["productivity", "business"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icons/badge-96.png", sizes: "96x96", type: "image/png", purpose: "monochrome" },
    ],
  };
}
