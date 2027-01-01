import { createSystem, defaultConfig, defineConfig } from "@chakra-ui/react";

const brandScale = Object.fromEntries(
  [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((step) => [
    step,
    { value: `var(--brand-${step})` },
  ]),
);

// Corners are 2 px, as in Tailwind (app/globals.css); "full" keeps its value.
const corners = Object.fromEntries(
  ["2xs", "xs", "sm", "md", "lg", "xl", "2xl", "3xl", "4xl"].map((step) => [step, { value: "2px" }]),
);

export const uiSystem = createSystem(
  defaultConfig,
  defineConfig({
    preflight: false,
    theme: {
      tokens: {
        colors: { brand: brandScale },
        fonts: {
          heading: { value: "var(--font-besley), Georgia, serif" },
          body: { value: "var(--font-libre-franklin), 'Franklin Gothic Medium', Arial, sans-serif" },
          mono: { value: "var(--font-courier-prime), 'Courier New', monospace" },
        },
        radii: corners,
      },
      semanticTokens: {
        colors: {
          brand: {
            contrast: { value: "var(--on-brand-action)" },
            fg: { value: "var(--brand-link)" },
            subtle: { value: "var(--brand-100)" },
            muted: { value: "var(--brand-200)" },
            emphasized: { value: "var(--brand-300)" },
            solid: { value: "var(--brand-action)" },
            focusRing: { value: "var(--focus-ring)" },
          },
          canvas: { value: "var(--canvas)" },
          surface: { value: "var(--surface)" },
          surfaceSubtle: { value: "var(--surface-subtle)" },
          surfaceHover: { value: "var(--surface-hover)" },
          surfaceActive: { value: "var(--surface-active)" },
          textPrimary: { value: "var(--text-primary)" },
          textSecondary: { value: "var(--text-secondary)" },
          textMuted: { value: "var(--text-muted)" },
          border: { value: "var(--border)" },
          controlBorder: { value: "var(--control-border)" },
          borderSubtle: { value: "var(--border-subtle)" },
          danger: { value: "var(--danger)" },
          dangerAction: { value: "var(--danger-action)" },
          onDangerAction: { value: "var(--on-danger-action)" },
          warning: { value: "var(--warning)" },
          success: { value: "var(--success)" },
          info: { value: "var(--info)" },
          focusRing: { value: "var(--focus-ring)" },
          brandPrimary: { value: "var(--brand-primary)" },
          editorialForest: { value: "var(--editorial-forest)" },
          editorialCream: { value: "var(--editorial-cream)" },
          editorialPaper: { value: "var(--editorial-paper)" },
          editorialCoralText: { value: "var(--editorial-coral-text)" },
        },
      },
    },
  }),
);
