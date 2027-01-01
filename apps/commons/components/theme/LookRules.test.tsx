import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The look's rules (arch redesign FRD, FR-1 to FR-5), read from the source so a
// page that breaks one fails here and not in review.

const root = process.cwd();
// Read once: several rules look at every component.
const sources = new Map<string, string>();
function read(path: string): string {
  const source = sources.get(path) ?? readFileSync(resolve(root, path), "utf8").replaceAll("\r\n", "\n");
  sources.set(path, source);
  return source;
}

function files(folder: string, ending: RegExp): string[] {
  return readdirSync(resolve(root, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && ending.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll("\\", "/"))
    .filter((path) => !path.startsWith("app/generated/"));
}

// Every line that matches, as "file:line: text".
function lines(paths: string[], pattern: RegExp): string[] {
  return paths.flatMap((path) => read(path).split("\n").flatMap((line, index) => (pattern.test(line) ? [`${path}:${index + 1}: ${line.trim().slice(0, 120)}`] : [])));
}

const components = files("components", /\.tsx?$/);
const pages = files("app", /\.tsx?$/);
const styles = [...files("app", /\.css$/), ...files("styles", /\.css$/), ...files("components", /\.css$/)];

// Folders whose pages have been swept: no corner, small size or capitals set by
// hand. Each row of the delivery plan adds its folders; the last one (B9) turns
// this into every component.
const SWEPT = ["components/ui/", "components/permissions/", "components/audit/", "components/premises/curate/", "components/premises/public/", "components/home/", "components/teams/", "components/marketing/premises/",
  "components/shell/", "components/workspace/WorkspaceNavigation.tsx", "components/guests/GuestNavigation.tsx", "components/channel/ChannelsNav.tsx", "components/direct/DirectMessagesNav.tsx",
  "components/saved-views/", "components/pages/PagesNav.tsx", "components/pages/PageTree.tsx", "components/notification/", "components/intelligence/catch-up/CatchUpButton.tsx", "components/theme/", "components/presence/StatusMenu.tsx", "components/auth/SignOutButton.tsx",
  "components/arches/", "components/decision/", "components/premises/record/", "components/work/adr/", "components/work/delivery/", "app/(workspace)/workspace/[workspaceId]/decisions/",
  "components/comment/", "components/discussion/", "app/(workspace)/workspace/[workspaceId]/discussions/"];
const swept = [...components, ...pages].filter((path) => SWEPT.some((folder) => path.startsWith(folder)));

// Every colour in the mock-ups.
const MOCK_UP = /#(f7f7f2|ffffff|192d20|4b5650|bfc6bd|7c887f|db7a6d|8f3026|255a3a|eee5d2|0f1b13|16251b|b9c2b8|3a4d40|7f9385|eba598|9fd3b4|6fae8a|5f7a66|fff8e9|12221a|a9bbae|c9d3cb|d5d8cb|a9b3a9)\b/i;
// The drawing and the logo are the same in both themes (FR-1). The QR code must
// be black on white to scan.
const OWN_COLOURS = /^components\/(arches|brand)\/|^components\/settings\/TwoStepSettings\.tsx$/;

// Before the first rule, so reading is not timed against one.
for (const path of [...components, ...pages, ...styles]) read(path);

describe("the look's rules", () => {
  it("finds the files it checks", () => {
    expect(components.length).toBeGreaterThan(200);
    expect(pages.length).toBeGreaterThan(50);
    expect(styles).toContain("styles/globals.css");
    expect(swept).toContain("components/ui/Button.tsx");
  });

  it("FR-1: no component writes out a colour from the mock-ups", () => {
    expect(lines(components.filter((path) => !OWN_COLOURS.test(path)), MOCK_UP)).toEqual([]);
  });

  it("FR-2: no font of the earlier look, by name or by variable", () => {
    expect(lines([...components, ...pages, ...styles], /geist|cormorant|instrument[-_ ]serif/i)).toEqual([]);
  });

  it("FR-3: every named corner is 2 px", () => {
    const theme = read("app/globals.css");
    for (const step of ["", "-xs", "-sm", "-md", "-lg", "-xl", "-2xl", "-3xl", "-4xl"]) expect(theme).toContain(`  --radius${step}: 2px;`);
  });

  it("FR-4: nothing behind a surface shows through it, and nothing is blurred", () => {
    expect(lines(styles, /backdrop-filter|\bblur\(/)).toEqual([]);
    expect(lines([...components, ...pages], /backdrop-(blur|saturate|filter|brightness|opacity)|backdropFilter/)).toEqual([]);
  });

  it("FR-4: no tilt, glow or drifting light, and the scroll animation is still there", () => {
    const css = read("styles/globals.css");
    for (const gone of ["--tilt-x", "--mx", ".mk-tilt", ".mk-glow", ".mk-light", "mk-drift", "mk-liquid"]) expect(css, gone).not.toContain(gone);
    // FR-38: the author keeps these.
    for (const kept of ["html.lenis", "[data-reveal]", "[data-reveal-stagger]", "animation-timeline: view()", ".mk-parallax", '.mk-navbar[data-hidden="true"]', ".text-reveal__phrase", ".mk-press", "scroll-padding-top: 88px"]) expect(css, kept).toContain(kept);
  });

  it("FR-5: the small step is never under 13 px, in compact density too", () => {
    expect(read("app/globals.css")).toContain("--text-xs: max(13px, 0.8125rem);");
  });

  it("FR-3 and FR-5: swept folders set no corner, small size, capitals or wide spacing by hand", () => {
    expect(lines(swept, /rounded-(\w+-)?\[/)).toEqual([]);
    expect(lines(swept, /text-\[(\d|1[0-2])(\.\d+)?px\]|text-\[0\.([0-7]\d*|80\d*|81[01]\d*)rem\]/)).toEqual([]);
    expect(lines(swept, /\buppercase\b|tracking-\[0\.\d+em\]|font-mono/)).toEqual([]);
  });
});
