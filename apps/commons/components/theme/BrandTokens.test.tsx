import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The colours of the arch redesign (TDD, "Tokens" and "Contrast"): each value,
// and every pair of colours that meets on screen, in both themes. A changed
// value fails here until the TDD's table is right again.

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8").replaceAll("\r\n", "\n");
const source = read("styles/globals.css");
const sheet = document.createElement("style");
sheet.textContent = source.slice(0, source.indexOf("\nhtml {"));
document.head.append(sheet);

type Mode = "light" | "dark";
const MODES = ["light", "dark"] as const;

const rules = Array.from(sheet.sheet?.cssRules ?? []) as CSSStyleRule[];
const light = rules.find((rule) => rule.selectorText === ":root")?.style;
const dark = rules.find((rule) => rule.selectorText === '[data-theme="dark"]')?.style;

function token(name: string, mode: Mode): string {
  const value = (mode === "dark" ? dark?.getPropertyValue(name) : "") || light?.getPropertyValue(name);
  if (!value) throw new Error(`Missing ${name} token in ${mode} theme`);
  const trimmed = value.trim();
  return trimmed.startsWith("var(") ? token(trimmed.slice(4, -1), mode) : trimmed;
}

function channels(hex: string): number[] {
  const parts = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1).match(/.{2}/g) : null;
  if (!parts) throw new Error(`Expected an opaque hex color, got ${hex}`);
  return parts.map((part) => parseInt(part, 16));
}

function luminance(hex: string): number {
  const [red, green, blue] = channels(hex).map((part) => part / 255).map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

// A translucent colour as the browser paints it over an opaque one.
function over(rgba: string, background: string): string {
  const parts = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(rgba);
  if (!parts) throw new Error(`Expected an rgba() color, got ${rgba}`);
  const alpha = Number(parts[4]);
  return `#${channels(background).map((under, index) => Math.round(Number(parts[index + 1]) * alpha + under * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`;
}

const PAPER = "--canvas";
const FIELD = "--surface";
const ACTIVE = "--surface-active";

// name, light, dark. One value means the same in both themes.
const VALUES: [string, string, string?][] = [
  ["--brand-primary", "#192d20"],
  [PAPER, "#f7f7f2", "#0f1b13"],
  [FIELD, "#ffffff", "#16251b"],
  ["--surface-subtle", "#f7f7f2", "#16251b"],
  ["--surface-hover", "#eef0e8", "#1c2e22"],
  [ACTIVE, "#e6e9e1", "#22352a"],
  ["--text-primary", "#192d20", "#eee5d2"],
  ["--text-secondary", "#4b5650", "#b9c2b8"],
  ["--text-muted", "#5a655e", "#9aa79d"],
  ["--border", "#bfc6bd", "#3a4d40"],
  ["--border-subtle", "#bfc6bd", "#3a4d40"],
  ["--control-border", "#7c887f", "#7f9385"],
  ["--brand-action", "#192d20", "#eee5d2"],
  ["--brand-action-hover", "#254632", "#fff8e9"],
  ["--brand-action-active", "#101e15", "#dcd2bc"],
  ["--on-brand-action", "#eee5d2", "#192d20"],
  ["--brand-link", "#255a3a", "#9fd3b4"],
  ["--success", "#255a3a", "#9fd3b4"],
  ["--focus-ring", "#255a3a", "#9fd3b4"],
  ["--attention", "#db7a6d"],
  ["--on-attention", "#192d20"],
  ["--attention-soft", "#f8e4df", "#33201c"],
  ["--attention-text", "#8f3026", "#eba598"],
  ["--status-decided", "#dcebe0", "#22352a"],
  ["--on-status-decided", "#1f5a3a", "#9fd3b4"],
  ["--status-proposal", "#f6ebcb", "#2a2a1f"],
  ["--on-status-proposal", "#7a5a12", "#e9c98f"],
  ["--status-replaced", "#eef0e8", "#22352a"],
  ["--on-status-replaced", "#4b5650", "#b9c2b8"],
  ["--sidebar", "#192d20"],
  ["--sidebar-text", "#c9d3cb"],
  ["--sidebar-muted", "#a9bbae"],
  ["--sidebar-active", "#f7f7f2", "#0f1b13"],
  ["--sidebar-active-text", "#192d20", "#eee5d2"],
  ["--sidebar-field", "#12221a"],
  ["--stone", "#eee5d2"],
  ["--plaque", "#fff8e9"],
  ["--pier-broken", "#db7a6d"],
  ["--reveal", "#5f7a66"],
  ["--mint", "#9fd3b4"],
  ["--on-mint", "#192d20"],
  ["--gone-on-mint", "#7a261d"],
  ["--ring-on-coral", "#192d20"],
  ["--ring-on-forest", "#9fd3b4"],
];

// The TDD's "Passes" table: foreground, background, the least it may be, and
// the ratio in light and in dark.
const TEXT = 4.5;
const CONTROL = 3;
const PAIRS: [string, string, number, number, number][] = [
  ["--text-primary", PAPER, TEXT, 13.59, 14.14],
  ["--text-primary", FIELD, TEXT, 14.61, 12.76],
  ["--text-primary", ACTIVE, TEXT, 11.9, 10.41],
  ["--text-secondary", PAPER, TEXT, 7.12, 9.67],
  ["--text-secondary", FIELD, TEXT, 7.65, 8.73],
  ["--text-secondary", ACTIVE, TEXT, 6.23, 7.12],
  ["--text-muted", PAPER, TEXT, 5.65, 7.07],
  ["--text-muted", FIELD, TEXT, 6.07, 6.38],
  ["--text-muted", ACTIVE, TEXT, 4.95, 5.21],
  ["--attention-text", PAPER, TEXT, 7.46, 8.74],
  ["--attention-text", FIELD, TEXT, 8.02, 7.89],
  ["--brand-link", PAPER, TEXT, 7.51, 10.49],
  ["--brand-link", FIELD, TEXT, 8.07, 9.47],
  ["--brand-link", ACTIVE, TEXT, 6.57, 7.73],
  ["--on-brand-action", "--brand-action", TEXT, 11.67, 11.67],
  ["--control-border", PAPER, CONTROL, 3.44, 5.41],
  ["--control-border", FIELD, CONTROL, 3.69, 4.88],
  ["--control-border", ACTIVE, CONTROL, 3.01, 3.98],
  ["--focus-ring", PAPER, CONTROL, 7.51, 10.49],
  ["--focus-ring", FIELD, CONTROL, 8.07, 9.47],
  ["--on-attention", "--attention", TEXT, 4.88, 4.88],
  ["--on-mint", "--mint", TEXT, 8.66, 8.66],
  ["--gone-on-mint", "--mint", TEXT, 5.87, 5.87],
  ["--brand-primary", "--plaque", TEXT, 13.81, 13.81],
  ["--brand-primary", "--stone", TEXT, 11.67, 11.67],
  ["--sidebar-text", "--sidebar", TEXT, 9.5, 9.5],
  ["--sidebar-muted", "--sidebar", TEXT, 7.24, 7.24],
  ["--on-status-decided", "--status-decided", TEXT, 6.59, 7.73],
  ["--on-status-proposal", "--status-proposal", TEXT, 5.35, 9.12],
  ["--attention-text", "--attention-soft", TEXT, 6.55, 7.6],
  // The rings the mock-ups got wrong, as fixed.
  ["--ring-on-coral", "--attention", CONTROL, 4.88, 4.88],
  ["--on-mint", "--mint", CONTROL, 8.66, 8.66],
  ["--ring-on-forest", "--sidebar", CONTROL, 8.66, 8.66],
];

// Pairs the table does not list, which meet on screen all the same.
const ALSO: [string, string, number][] = [
  ["--on-brand-action", "--brand-action-hover", TEXT],
  ["--on-brand-action", "--brand-action-active", TEXT],
  ["--on-brand-accent", "--brand-accent", TEXT],
  ["--on-danger-action", "--danger-action", TEXT],
  ["--on-status-replaced", "--status-replaced", TEXT],
  ["--sidebar-text-strong", "--sidebar", TEXT],
  ["--sidebar-text", "--sidebar-field", TEXT],
  ["--sidebar-muted", "--sidebar-field", TEXT],
  ["--sidebar-active-text", "--sidebar-active", TEXT],
  ["--text-muted", "--sidebar-active", TEXT],
  ["--text-muted", "--surface-hover", TEXT],
  ["--brand-link", "--callout", TEXT],
  ["--brand-link-hover", FIELD, TEXT],
  ["--danger", FIELD, TEXT],
  ["--danger", PAPER, TEXT],
  ["--warning", FIELD, TEXT],
  ["--info", FIELD, TEXT],
  ["--editorial-cream", "--editorial-forest", TEXT],
  ["--editorial-coral-on-dark", "--editorial-forest", TEXT],
  ["--editorial-coral-on-dark", "--editorial-stage-surface", TEXT],
  ["--editorial-stage-muted", "--editorial-stage-surface", TEXT],
  ["--editorial-coral-text", "--editorial-paper", TEXT],
  ["--mint", "--editorial-stage-surface", TEXT],
];

describe("the colour tokens", () => {
  it.each(VALUES)("%s", (name, lightValue, darkValue = lightValue) => {
    expect(token(name, "light")).toBe(lightValue);
    expect(token(name, "dark")).toBe(darkValue);
  });

  it("the arrow in a select carries the muted text colour, which an address cannot take from a variable", () => {
    for (const mode of MODES) expect(token("--select-chevron", mode)).toContain(`stroke='%23${token("--text-muted", mode).slice(1)}'`);
  });
});

describe("contrast (WCAG 2.2 AA)", () => {
  it.each(PAIRS)("%s on %s", (foreground, background, least, lightRatio, darkRatio) => {
    for (const mode of MODES) {
      const ratio = contrast(token(foreground, mode), token(background, mode));
      expect(ratio, mode).toBeGreaterThanOrEqual(least);
      expect(Math.abs(ratio - (mode === "light" ? lightRatio : darkRatio)), `${mode}: ${ratio.toFixed(2)}`).toBeLessThanOrEqual(0.011);
    }
  });

  it.each(ALSO)("%s on %s", (foreground, background, least) => {
    for (const mode of MODES) expect(contrast(token(foreground, mode), token(background, mode)), mode).toBeGreaterThanOrEqual(least);
  });

  it("a placeholder on a plaque, which stays cream in dark, is readable in light only: on a plaque text is forest", () => {
    expect(contrast(token("--text-muted", "light"), token("--plaque", "light"))).toBeGreaterThanOrEqual(TEXT);
    for (const mode of MODES) expect(contrast(token("--brand-primary", mode), token("--plaque", mode))).toBeGreaterThanOrEqual(TEXT);
  });

  it("text in the rail stays readable on a row under the pointer (#177, found by axe)", () => {
    for (const mode of MODES) {
      const row = over(token("--sidebar-hover", mode), token("--sidebar", mode));
      for (const text of ["--sidebar-text", "--sidebar-text-strong", "--sidebar-muted"]) {
        expect(contrast(token(text, mode), row), `${text} on ${row} (${mode})`).toBeGreaterThanOrEqual(TEXT);
      }
    }
  });
});

describe("the focus ring", () => {
  // The value a rule gives a property, for a selector as written in the file.
  const given = (selector: string, property: string) => {
    const block = source.match(/[^{}]+\{[^{}]*\}/g)?.find((rule) => {
      const names = rule.slice(0, rule.indexOf("{")).replace(/\/\*[\s\S]*?\*\//g, "").split(",\n").map((name) => name.trim());
      return names.includes(selector) && rule.includes(`${property}:`);
    });
    return block?.match(new RegExp(`${property}: ([^;]+);`))?.[1];
  };

  it("is 3 px, 2 px away", () => {
    expect(given(":focus-visible", "outline")).toBe("3px solid var(--focus-ring)");
    expect(given(":focus-visible", "outline-offset")).toBe("2px");
  });

  it("is at least 3:1 on every surface, because surfaces that are not paper name their own", () => {
    const surfaces: [string, string][] = [
      [".bg-sidebar", "--sidebar"],
      [".bg-auth-stage", "--auth-stage"],
      [".on-forest", "--brand-primary"],
      [".mk-forest", "--sidebar"],
      [".on-coral", "--attention"],
      [".on-mint", "--mint"],
      [".canopy-panel", FIELD],
      [".bg-sidebar-active:not(:focus-visible)", "--sidebar-active"],
    ];
    for (const [selector, background] of surfaces) {
      const ring = given(selector, "--focus-ring")?.slice(4, -1);
      expect(ring, selector).toBeTruthy();
      for (const mode of MODES) expect(contrast(token(ring!, mode), token(background, mode)), `${selector} (${mode})`).toBeGreaterThanOrEqual(CONTROL);
    }
  });
});
