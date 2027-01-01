# TDD: The arch redesign

Status: draft for the author's review, 2027-01-01 · Issue #457. Implements `FRD.md`. Checked against `dev` at cf18104.

## Context

All under `apps/commons`.

| Code | Today |
| --- | --- |
| `styles/globals.css` | Every token, `:root` and `[data-theme="dark"]`; also `--mk-*`, `.mk-*`, `.glass*`, `.canopy-*`, `type-canopy-*` |
| `app/globals.css` | Maps them to Tailwind with `@theme inline`; fonts as `--font-sans`, `--font-serif`, `--font-display`, `--font-mono` |
| `lib/ui-system.ts` | Maps Chakra to the same variables |
| `app/layout.tsx`, `app/manifest.ts` | Geist, Geist Mono, Cormorant Garamond, Instrument Serif; theme colours written out; the old title |
| `components/marketing/*` | `MarketingShell`, `landing.tsx` (shared class strings), `MotionRoot`, `ProductShot` |
| `components/shell/WorkspaceAppShell.tsx`, `components/workspace/WorkspaceNavigation.tsx`, `WorkspaceSwitcher.tsx` | Rail, drawer, top bar |
| `components/ui/Canopy.tsx` and siblings | Pills, badges, cards, context panel, tables |
| `docs/DESIGN_SYSTEM.md` | The Canopy guide, to be rewritten |

Counted in `components` and `app`: 71 pages; 338 uses of `rounded-[…]`; 22 files with glass; 93 files with type under 13 px. Colours are already variables, except the provider logos and the QR code, which stay as they are.

## Tokens

Names stay. Values change. Values not listed stay.

| Variable | Light | Dark |
| --- | --- | --- |
| `--canvas` (paper) | `#F7F7F2` | `#0F1B13` |
| `--surface` (field) | `#FFFFFF` | `#16251B` |
| `--surface-subtle` | `#F7F7F2` | `#16251B` |
| `--surface-hover` | `#EEF0E8` | `#1C2E22` |
| `--surface-active` | `#E6E9E1` | `#22352A` |
| `--text-primary` (ink) | `#192D20` | `#EEE5D2` |
| `--text-secondary` (soft) | `#4B5650` | `#B9C2B8` |
| `--text-muted` | `#5A655E` | `#9AA79D` |
| `--border`, `--border-subtle` (line) | `#BFC6BD` | `#3A4D40` |
| `--control-border` (edge) | `#7C887F` | `#7F9385` |
| `--brand-action` / hover / active | `#192D20` / `#254632` / `#101E15` | `#EEE5D2` / `#FFF8E9` / `#DCD2BC` |
| `--on-brand-action` | `#EEE5D2` | `#192D20` |
| `--brand-link`, `--success` | `#255A3A` | `#9FD3B4` |
| `--focus-ring` | `#255A3A` | `#9FD3B4` |
| `--attention` / on | `#DB7A6D` / `#192D20` | the same |
| `--attention-soft` / `--attention-text` | `#F8E4DF` / `#8F3026` | `#33201C` / `#EBA598` |
| `--status-decided` / on | `#DCEBE0` / `#1F5A3A` | `#22352A` / `#9FD3B4` |
| `--status-proposal` / on | `#F6EBCB` / `#7A5A12` | `#2A2A1F` / `#E9C98F` |
| `--status-replaced` / on | `#EEF0E8` / `#4B5650` | `#22352A` / `#B9C2B8` |
| `--sidebar` | `#192D20` | `#192D20`, with a `--border` line on its right |
| `--sidebar-text`, `--sidebar-muted` | `#C9D3CB`, `#A9BBAE` | the same |
| `--sidebar-active` / text (new) | `var(--canvas)` / `var(--text-primary)` | the same |
| `--sidebar-field` | `#12221A` | the same |
| `--glass-*` | Solid: `var(--surface)` or `var(--canvas)`, line `var(--border)` | the same |
| `--shadow-card`, `--shadow-lift` | `none` | `none` |
| `--mk-bg`, `--mk-ink`, `--mk-muted`, `--mk-line`, `--mk-coral`, `--mk-accent` | The app's canvas, ink, soft, line, attention text, link | the same |

New variables: `--stone #EEE5D2`, `--plaque #FFF8E9`, `--pier-broken #DB7A6D`, `--reveal #5F7A66`, `--mint #9FD3B4`, `--on-mint #192D20`, `--ring-on-coral #192D20`, `--ring-on-forest #9FD3B4`. They are the same in both themes, because the drawing is the same object in both.

`--select-chevron` holds its colour inside a data address and must be changed by hand: `%235A655E` light, `%239AA79D` dark. `app/layout.tsx` and `manifest.ts` repeat the canvas colours: `#F7F7F2`, `#0F1B13`, brand `#192D20`.

**Corners.** `@theme` sets `--radius-xs` to `--radius-4xl` to `2px`, which changes every `rounded-lg` and its kin. A one-time script turns `rounded-[…]` into `rounded-sm`, leaving `rounded-full`. Pills that use `rounded-full` and hold text become `rounded-sm` by hand.

**Fonts.** `next/font/google`: Besley (variable, latin and latin-ext), Libre Franklin (variable, the same), Courier Prime (400, 700, `preload: false`). `--font-serif` and `--font-display` point to Besley, `--font-sans` to Libre Franklin, `--font-mono` to Courier Prime. The `font-data.json` of the installed Next 16.4.6 lists all three. Five places read the old font variables directly (`landing.tsx`, and `globals.css` lines near 230, 355, 361, 369 and 379); they move to the new names.

| Use | Size / line | Weight, spacing |
| --- | --- | --- |
| Landing title | `clamp(50px, 8.3vw, 120px)` / .98 | 500, -.04em |
| Landing section | `clamp(32px, 3.8vw, 54px)` / 1.08 | 500, -.025em |
| Premise title | `clamp(44px, 7.6vw, 110px)` / 1 | 500, -.04em |
| App page title | 46 px, 34 on phones / 1.1 | 500, -.025em |
| App section, side section | 25 px, 21 px / 1.25 | 500, -.01em |
| Body | 16 px app, 18 px public / 1.55 | 400 |
| Label, button | 15 px / 1.3 | 600 |
| Small | 13 px / 1.45 | 400 or 600 |

`type-canopy-title` and `type-canopy-label` keep their names and change inside: the label becomes Libre Franklin 600, 15 px, no capitals, no spacing. 64 files that ask for mono or capitals by hand are cleaned by the sweep.

## Contrast

Computed with the WCAG 2.2 formula on 2027-01-01. Text needs 4.5, large text and controls 3.

### Passes

| Pair | Light | Dark |
| --- | --- | --- |
| Ink on paper / field / active | 13.59 / 14.61 / 11.90 | 14.14 / 12.76 / 10.41 |
| Soft on paper / field / active | 7.12 / 7.65 / 6.23 | 9.67 / 8.73 / 7.12 |
| Muted on paper / field / active | 5.65 / 6.07 / 4.95 | 7.07 / 6.38 / 5.21 |
| Broken text on paper / field | 7.46 / 8.02 | 8.74 / 7.89 |
| Link on paper / field / active | 7.51 / 8.07 / 6.57 | 10.49 / 9.47 / 7.73 |
| Button text on button | 11.67 | 11.67 |
| Edge on paper / field / active | 3.44 / 3.69 / 3.01 | 5.41 / 4.88 / 3.98 |
| Focus ring on paper / field | 7.51 / 8.07 | 10.49 / 9.47 |
| Ink on coral / mint / plaque / stone | 4.88 / 8.66 / 13.81 / 11.67 | the same |
| Rail text / labels on forest | 9.50 / 7.24 | the same |
| Decided, proposal, attention pills | 6.59, 5.35, 6.55 | 7.73, 9.12, 7.60 |

### Failures in the mock-ups, and the fix

| Pair | Ratio | Needs | Fix |
| --- | --- | --- | --- |
| Focus `#6FAE8A` on paper / white | 2.41 / 2.59 | 3 | `#255A3A` in light |
| The same on mint / coral | 1.54 / 1.15 | 3 | Ink ring on mint and coral |
| Landing focus `#192D20` on the forest section | 1.00 | 3 | `#9FD3B4` (8.66) |
| Premise page focus `#255A3A` on coral / forest header | 2.70 / 1.81 | 3 | Ink on coral (4.88); mint on forest |
| Placeholder `#757575` on plaque / dark field | 4.36 / 3.47 | 4.5 | `--text-muted` (5.74 / 6.38) |
| Coral shapes on light paper / beside stone | 2.78 / 2.39 | 3 | Every pier has a 1.5 px ink outline, drops, and says "No longer true" |
| Line on paper, light / dark | 1.62 / 1.95 | 3 if it marks a control | Decoration only. Controls use edge |
| Landing hairline `#A9B3A9`; rule on mint | 2.01; 1.90 | as above | Decoration only |
| Dark rail beside dark paper | 1.21 | none | A line on the rail's edge |

A Vitest suite, `BrandTokens.test.tsx` rewritten, reads the CSS file and computes every row above, so a changed value fails the build.

## The logo

`components/brand/LogoMark.tsx`:

```tsx
// viewBox 0 0 32 22, one path, currentColor, aria-hidden. The link that holds it has the name.
const DOUBLE = "M0 0H32V22H28V15a5 5 0 0 0-10 0V22H14V15a5 5 0 0 0-10 0V22H0Z";
// viewBox 0 0 16 16, for 16 px: one arch.
const SINGLE = "M3 4H13V13H11V9.5a3 3 0 0 0-6 0V13H3Z";
```

I drew both at 16, 32 and 48 px. At 16 px in a tile, the double arch is 13 px wide, its openings about 4 px and its outer piers under 2, and it reads as a smudge. At 32 it is clear. The single arch is clear at 16.

| File | What |
| --- | --- |
| `app/icon.svg` | Single arch, cream on a forest tile |
| `app/favicon.ico` | 16: single. 32 and 48: double |
| `public/icons/icon-192.png`, `icon-512.png` | Double arch, 64% of the width, on forest |
| `icon-maskable-512.png` | The same at 52%, full-bleed forest |
| `apple-touch-icon.png` | 180 px, no transparency |
| `badge-96.png` | Single arch, white on transparent |
| `app/opengraph-image.tsx` | `ImageResponse`: wordmark, the line "It was right at the time.", a three-pier bridge |

`scripts/make-icons.mjs` draws the PNG and ICO files from the two paths with Playwright, which is already installed, so nobody edits them by hand. Names stay, because `public/sw.js` and the manifest use them. The service worker's cache version goes up by one.

**Email** clients drop SVG. The digest and invitations use a 64 × 44 PNG with `alt="Commons"`, served from the site, beside the word in Georgia. Email colours follow: paper `#F7F7F2`, ink `#192D20`, accent `#8F3026`.

Delete `public/{file,globe,next,vercel,window}.svg` after a search shows they are unused.

**Metadata.** `app/layout.tsx`: `metadataBase` from the site address; title template `%s | Commons`; default title "Commons: decisions that know when they stop being right"; description "Commons keeps the reasons behind your team's decisions. When a reason stops being true, the decision comes back to you." Until Public Premises' second release the second sentence is "It brings each one back on the day you choose to look again." (see "Landing").

## The bridge

`components/arches/Arches.tsx`, pure layout in `lib/arches/layout.ts`.

```ts
type Pier = { id: string; text: string; state: "HOLDS" | "GAVE_WAY"; premise?: { number: number }; detail: ReactNode };
<Arches title="Sessions live in Redis" band="Reopened 20 March" piers={piers} empty={…} label="What this rests on" />
```

- With `p` the distance between piers: pier width `.4667p`, pier `i` at `i·p`, arch `i` at `.2333p + i·p` and `p` wide, a row of `n` is `(n − 1 + .4667)·p` wide, and the arch is `.6333p` high. These are the mock-up's numbers.
- `perRow = clamp(1, floor(width / 190 + .5333), 4)`; `p = min(248, width / (perRow − .5333))`. A container query measures the column, not the window. At 360 px, with a 320 px column, that gives 2 piers a row and `p` 218.
- Rows are balanced: 5 is 3 and 2, 6 is 3 and 3, 7 is 4 and 3, 10 is 4, 3 and 3. The title runs along the top row; the other rows' bands are blank.
- One pier: a flat beam and no arch. None: the empty line.
- **Drop:** `translateY(16px) rotate(-1.4deg)`, 650 ms, `cubic-bezier(.55, 0, .85, .5)`; on the landing page `translateY(26px) rotate(1.6deg)`. An arch whose left or right pier gave way turns 4 degrees about its other end. If both did, it drops 16 px flat.
- SVG patterns get an id from `useId`, since a page can hold two bridges.
- Markup: `<ol aria-label>` of `<button aria-pressed>`; the arches are `aria-hidden`. The detail follows in `role="status"`, filled only on selection or when a state changes, so it is not read on load.
- The list form is the same `<ol>` with the drawing switched off: under 260 px of column, at large text sizes (the query uses `rem`), in print, and in forced colours with outlines kept.

The record builds `piers` from `decision.assumptions` and works before Public Premises exists: a reason is shown as gave way when its `state` is `FAILED`. The premise number and "how it is checked" come with that project's row A8. Before the drawing loads, its height is reserved.

## Pages

### Landing

`app/(marketing)/page.tsx` becomes a server component with one client island, `HeroBridge`. Gutters are 72 px, 22 px under 800. Copy comes from the mock-up with the changes in the PRD. Pictures: `scripts/take-screenshots.mjs` signs in to a seeded workspace and takes each in both themes; the finish row runs it, since the pages must be done first.

The hero says "When a reason stops being true, the decision comes back to you." Today that happens on the revisit date the team chose, when a person marks a reason as failed. Until Public Premises' second release, the sentence under it is: "Commons keeps the reasons behind your team's decisions, and brings each one back on the day you choose to look again." B4 ships that one. B10 puts the mock-up's line in with the second release. The same holds for the description in the page's metadata (B2).

**The premise sections** are row B10, and sections 1 and 2 read `premisesLive()` (is any premise published). B4 leaves them out. Final copy:

*Section 1, after the story. Live with the first release.*

> **Some reasons are out of date before you finish writing**
>
> Write down why you chose something. If it rests on a public fact that is no longer true, Commons tells you there and then, with the date and the source. You can change it, or rely on it anyway and say why.
>
> Example: "Node 20 gets security fixes." Node 20 no longer gets security fixes. It stopped on 30 April 2026. Source: Node.js release schedule. P-0060. Change it / Rely on it anyway / Not about this
>
> Commons checks by fixed rules. Your draft is not sent anywhere to do it.

*Section 2. Live with the first release.*

> **Your reasons are not only yours**
>
> Other teams rest decisions on the same facts. Public Premises gives each fact a number, a source and a current answer. A person confirms every change. Anyone can read it and cite it.
>
> (The table, from the real register. Columns: Number, Premise, Is it true today?, Source. Filters: All, Still true, No longer true.)
>
> See all {count} premises
>
> **Put the number where the code is**
>
> Write it in a comment, a pull request or an architecture record. Anyone who reads it can look up whether it still holds.

With the second release this line joins the first paragraph: "Commons checks the sources every day, and reopens your decision when an answer changes."

*Section 3, before the closing call. Approved by the author; **the corrected numbers, 5 and 2, await the author's OK.** Shown when `premises/examples.json` exists; it does not wait for the register.*

> **What did you decide that is no longer true?**
>
> On 1 January 2027 we checked 20 public projects that write down their decisions. In 5 we found something worth acting on. In 2 of those, a decision relied on software that had already been dropped when it was written.
>
> That is our own reading. On 1 January 2027 we wrote to four maintainers, about four of the five findings.
>
> Start a workspace / Read the register

The numbers and the last sentence come from that file (`maintainersAsked`). It must not say "the projects' maintainers", since one finding has not been sent to anyone. "Read the register" appears only once the register is live. The mock-up's repository box and its sample results are not built.

### Scroll animation

It stays, in the public layout and in `WorkspaceAppShell`. What B1 and B4 do to each part:

| Part | Keep | Change |
| --- | --- | --- |
| `SmoothScroll` (Lenis) and the `lenis` package | All of it: easing .12, the 88 px offset for links, native keyboard, touch and nested panels | Nothing |
| `MotionRoot`: sections (`data-reveal`) | Tagging, the observer at 15%, first screen shown at once, focus and hash reveal, reduced motion | Nothing |
| `MotionRoot`: lists (`data-reveal-stagger`) | Timing, at most six steps | **How lists are found.** Today: a `ul`, `ol` or `div` whose children all have the class `glass` or are `li`. New: an element with `data-stagger`, or one whose children are all `li`. Every grid of cards gets `data-stagger` by hand. `glass` is no longer read |
| `MotionRoot`: pointer and lights | | Remove the pointer listener, `data-tilt`, `data-glow`, and the `.mk-light` observer |
| `globals.css` | `html.lenis`, `.mk-motion` rules, `.mk-parallax`, `.mk-navbar`, `.text-reveal`, `.mk-pill`, `.mk-press`, `.mk-page-enter`, `scroll-padding-top`, and their reduced-motion rules | Remove `.mk-tilt`, `.mk-glow`, `.mk-light`, `.mk-pill-liquid` and the glass rules |
| `ProductShot` | The `mk-parallax` layer | The frame becomes a 1 px line with 2 px corners; no `glass`, no `mk-tilt` |
| Navbar | `useHideOnScroll`, 240 ms | Solid paper with a line under it. The active link keeps its sliding marker, now an underline |
| `TextReveal` | Phrases and delays | Besley, and ink, mint or coral by the surface. The landing title uses it, in two phrases |

`data-stagger` marks: the story's steps (an `ol`, found by itself), the five features, the cards on `/features`, `/decisions`, `/security` and `/about`. Until B4 has moved a page's cards, `MotionRoot` accepts both the attribute and `glass`, so nothing stops in between. B1 keeps the class name `glass` in the markup, as a flat style; B4 takes the name away and the old test with it.

**The hero bridge and scrolling.**

- It sits in the first screen, so its section is never hidden and never waits.
- Its 1.5 s starts when half of it is in view and the tab is visible, by its own `IntersectionObserver`. It does not read the scroll position, so easing neither starts nor delays it. Leaving before then resets the wait.
- The drop moves the pier and arch inside the drawing. The section's entrance moves the section. They are different elements, so the two transforms never meet. The bridge is not inside `.mk-parallax`.
- It has no scrolling area of its own, so Lenis treats the wheel over it as the page's. Selecting a pier changes only its own state; focus goes with `preventScroll` where the code moves it.
- On the record page, in the app, the same component follows the same rules inside the app's `SmoothScroll`.

### Rail and top bar

`WorkspaceNavigation.tsx` keeps its data and links, regrouped as in the FRD. H7 adds Teams, guest navigation and Organization settings to the same file, so this row starts after those have merged. The active row has `background: var(--sidebar-active)`, loses its right corners, and reaches the rail's edge.

### Decision record

The page's `max-w-[60rem]` goes. Columns are `minmax(0, 1fr) 306px`, 48 px apart, from 1,080 px up. `DecisionRail` shows from 1,600 px; below that the breadcrumb leads back to the list, and the list remembers its scroll and filters.

| Today's piece | New place |
| --- | --- |
| Badges, number, delivery chip, AI label | Under the title |
| Save, Remind me, Follow-ups, Ask, ADR, Edit, Finalize, Replace, Delete | Top bar; all but three under "More" on phones |
| Failed assumption warning | The bridge, and the reopened band when it exists |
| Assumptions, in details | "What it rests on" |
| Template fields, rationale | "Why we chose it" |
| Options matrix, alternatives | "What we turned down" |
| Attachments, pages, source, message and poll source | After those, unchanged |
| Delivery, checks, follow-ups, banner | After those, unchanged |
| Dissent, objections | Side: "Who objected" |
| Reviews | Side: "Who agreed" |
| Owner, type, confidence, reversibility, dates | Side: "Details" |
| Links, graph link | Side: "Related decisions" |
| Replacement, revision and follow-through history | Side: "History", with "See every change" |

### Home and discussion

Home keeps its queries. Needs you cards lose their boxes and are divided by lines; the first reopened one has a coral band. `HomeActions` gains "Change my answer", which shows both buttons again and sends a second answer. Catch me up, health, pick up where you left off and workspaces stay. "What we rely on" is a slot that Public Premises A10 fills.

The discussion page keeps `DiscussionContext` as the side column. The proposal card is mint with ink text. Typing, presence, reactions, pins and polls are not touched.

### The sweep

Four agents each take a folder: settings and auth; channels, direct messages, search; pages and databases; tasks, projects, cycles, automations. For each page, in both themes, at 360 and 1280: no cut text, no glass, entrances still run, no coral text, no type under 13 px, edges on controls. They change class names only, never behaviour.

## Tests this breaks

| File | What it expects today | Change |
| --- | --- | --- |
| `components/theme/BrandTokens.test.tsx` | Old values, hover mixes written out | Rewritten as above |
| `components/marketing/PublicLanding.test.tsx` | Title "Where your team's reasoning lives.", "Get started free", "See the product", 6 pictures, 11 third-level headings, "Commons in numbers" | Rewritten; `LANDING_PATHS` gains `/premises` |
| `components/marketing/MarketingShell.test.tsx`, `press.test.tsx` | `nav-pill`, `mk-page-enter`, press classes | Rewritten. Keep "Site" and "Site menu" |
| `components/marketing/FeaturesDecisions.test.tsx` | Headings and pictures on `/features` | Should pass. Check |
| `WorkspaceNavigation.test.tsx`, `WorkspaceAppShell.test.tsx`, `WorkspaceSwitcher.test.tsx` | Names, and the first five workspace links in order | The order only |
| `HomePage.test.tsx`, `Canopy.test.tsx`, `DecisionFlow.test.tsx`, `DiscussionDetailPage.test.tsx` | Some class names and headings | Update what moves |
| `e2e/landing-bands.spec.ts` | `data-band`, `rgb(25, 45, 32)`, the straddling picture | Deleted |
| `e2e/landing-motion.spec.ts` | Lenis, hiding navbar, entrances, drift, tilt, glow, lights | **Stays.** "Screenshots drift with scroll and tilt…" keeps its drift part and loses tilt and glow. "On a touch screen nothing tilts" goes. "The hero light pauses…" becomes "nothing repeats for ever". Every other test stays as it is, with selectors following the new headings. Added: each section of the new landing page enters on scroll, and its lists follow one by one |
| New `e2e/landing-bridge.spec.ts` | | The bridge, and the wheel over it |
| `e2e/smoke.spec.ts` lines 13, 19, 362 to 399 | Landing title, the navbar pill, "Your workspaces" | The first two change |
| `e2e/performance.spec.ts` | A cap on glass; only transform and opacity move | Cap becomes none; the rest stays |
| `e2e/a11y.spec.ts` | Path lists | Add new paths |
| `e2e/intelligence/ask.spec.ts:62`, `catch-up.spec.ts:118`, `e2e/work/cycles.spec.ts:38`, `why.spec.ts:87` | Links in the rail by name | Pass if names stay and "More" is open |

## Test plan

| Requirement | Suite | Test |
| --- | --- | --- |
| FR-1 to FR-8 | Vitest `BrandTokens`; `styles/rules.test.ts` | Contrast table; no mock-up hex, `backdrop-filter`, small type or `rounded-[` in components |
| FR-9 to FR-13 | Vitest `LogoMark`; Playwright `e2e/brand.spec.ts` | One name; each icon's size; title and social image on every public page |
| FR-15 to FR-21 | Vitest `PublicLanding`; Playwright `landing-bridge.spec.ts` | Without JavaScript, reduced motion, 1.5 s drop, no drop after touch, PostgreSQL stays; premises on and off |
| FR-38 to FR-41 | `e2e/landing-motion.spec.ts`; Vitest `MotionRoot.test.tsx` | The kept tests unchanged in timing; lists found by `data-stagger` with no `glass` in the page; every new section enters; wheel over the bridge; smooth scrolling in the app |
| FR-22 to FR-29 | Existing suites; Playwright `e2e/rail.spec.ts` | Every entry in the table by keyboard, at 360 and 1280 |
| FR-30 to FR-37 | Vitest `lib/arches/layout.test.ts`, `Arches.test.tsx` | 0 to 10 reasons at 280, 320, 742 and 1,200 px; names; 500-character text; live drop announced once |
| NFR-1 | `e2e/a11y.spec.ts` | Both themes |
| NFR-4 | Lighthouse by hand, before and after | Numbers in the pull request |

## Rollout

1. B1 lands first and changes every page at once. It is the visible moment: merge it early in the day and look at ten pages before going on.
2. Nothing to set up. No migration, no variable.
3. Release with Public Premises or alone, on the author's word. The installed app's icon changes when the phone refreshes the manifest, which may take days.
4. Backing out: revert B1 for colours and type. Each page's row reverts alone.
5. Update the canvas "Built" boards after release (desktop, tablet and phone, light and dark).

## Delivery plan

**Now** means it does not touch a file H7 is changing. One issue, branch and worktree per row; merged one at a time when every check passes.

| # | Row | Owns | Covers | Starts |
| --- | --- | --- | --- | --- |
| B1 | Tokens, fonts, corners, no glass; contrast and rule tests; first rewrite of the guide | `styles/globals.css`, `app/globals.css`, `lib/ui-system.ts`, fonts in `app/layout.tsx`, `components/ui/*`, `BrandTokens.test.tsx`, `docs/DESIGN_SYSTEM.md` | FR-1 to FR-8, FR-38 (its CSS) | **Now**. Keeps every scroll rule listed under "Scroll animation". The `rounded-[` script runs at merge time, and again in B9 for H7's files |
| B2 | Logo, icons, metadata, social image, emails | `components/brand/*`, `app/icon.svg`, `favicon.ico`, `opengraph-image.tsx`, `manifest.ts`, metadata in `layout.tsx`, `public/icons/*`, `scripts/make-icons.mjs`, email templates | FR-9 to FR-14 | **Now** |
| B3 | The bridge | `components/arches/*`, `lib/arches/*` | FR-30 to FR-37 | **Now** |
| B4 | Landing page, public navbar and footer | `app/(marketing)/page.tsx`, `layout.tsx`, `components/marketing/*`, `e2e/landing-*` | FR-15 to FR-18, FR-21, FR-38 to FR-41 | **Now**, on B1 and B3. Without the premise sections |
| B4b | Every other public page at the same quality as the landing page, and the "no longer true" section | `/features`, `/decisions`, `/about`, `/security`, `/changelog`, `/roadmap`, `/privacy`, `/terms`, sign-in, register, join, unsubscribe, `/start`, `/offline`; `premises/examples.json` | FR-15 (section 3), FR-20, FR-38 to FR-41 | After B4 |
| B5 | Rail, drawer, top bar | `components/shell/*`, `components/workspace/WorkspaceNavigation.tsx`, `WorkspaceSwitcher.tsx` | FR-22 to FR-24 | After H7's Teams and Guests rows |
| B6 | Decision record | `decisions/[decisionId]/page.tsx`, `decisions/layout.tsx`, record components | FR-27 | After H7's Permissions row, and Public Premises A8 or with its slot empty |
| B7 | Home | `components/home/*` | FR-25, FR-26 | After H7's foundation |
| B8 | Discussion page | The discussion page and `components/discussion/*` | FR-28 | After H7's Teams row |
| B10 | The landing page's premise sections | `components/marketing/premises/*`, `premises/examples.json`, their place in `page.tsx` | FR-15 (the three sections), FR-39 | Section 3 ships with B4b. Sections 1 and 2 after Public Premises A7, with its first release |
| B9 | Sweep, pictures, tests, the guide's final text | Class names elsewhere; `public/landing/*`; `e2e/a11y.spec.ts` | FR-19, FR-20, FR-29, NFR-1, NFR-2 | Last, after H7's finish row |

**Scope:** the author wants the new design on every public page and across the whole app, so all rows ship. Nothing is cut without asking the author.

## Alternatives considered

- **Dropping smooth scrolling and the entrances with the glass.** An earlier draft of this document did. The author keeps them.
- **A new token set beside the old.** Two looks for weeks, and every page edited.
- **A canvas or an image for the bridge.** Not readable, not selectable, blurred when zoomed.
- **Ten piers in one scrolling row.** Hides the failed one off screen.
- **The single arch as the logo everywhere.** Simpler, but the double arch is the author's mark and reads well from 20 px up.
- **Keeping the mock-up's focus green and adding an outline to it.** Two rings where one dark ring works.

## January list

- Illustrated empty states using the arch.
- High contrast theme.
- A page in the app that shows every component in both themes.
- Redraw the decision graph with arches.
