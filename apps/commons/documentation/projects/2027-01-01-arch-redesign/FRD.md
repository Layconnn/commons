# FRD: The arch redesign

Status: approved by the author, 2027-01-01 · Issue #457. Requirements for `PRD.md`; design in `TDD.md`.

## Summary

Words used here: **paper** is the page colour; **field** a raised surface; **ink** the text colour; **edge** a control's border; **line** a decorative hairline; **forest** `#192D20`; **pier** the drawing of one reason; **rail** the left navigation.

## Flows

**F1. A visitor lands.** Scrolling is eased, as today. They read "It was right at the time." Beside it a bridge stands on three reasons. After a moment one drops and the bridge sags: "Redis is BSD licensed. No longer true." They scroll through one example story, then start a workspace.

**F2. A member opens a reopened decision.** At the top: what gave way and two actions. Below, the bridge with one dropped pier. They select a pier, and read how it is checked.

**F3. The same by keyboard and screen reader.** Tab reaches the reasons as a list: "1 of 3, Redis is BSD licensed, no longer true, button, pressed". Enter shows its detail.

## Functional requirements

### Look

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Every page uses the new colours in light and dark through the existing variables | G1 | No component contains one of the mock-ups' hex values, except the arch drawing and the logo |
| FR-2 | Titles are Besley 500; everything else Libre Franklin; code Courier Prime | G1 | No Geist, Cormorant or Instrument file is requested |
| FR-3 | Corners are 2 px. Round stays for avatars, count badges, switches and radio buttons | G1 | |
| FR-4 | No glass, blur, pointer glow, pointer tilt or drifting lights. Floating layers are solid with an edge. Scroll animation is not part of this and stays (FR-38) | G1 | No `backdrop-filter` in the built CSS |
| FR-5 | Body text is 16 px in the app and 18 px on public pages. Nothing is under 13 px | G5 | Today's 11 and 12 px labels move to 13 |
| FR-6 | Buttons and fields are at least 44 px high on touch screens, 36 px in dense rows with a mouse | G5 | |
| FR-7 | A focus ring of 3 px, 2 px away, at least 3:1 against what is behind it | G5 | On paper, field, mint, coral, forest and the rail |
| FR-8 | State is never shown by colour alone | G5 | In greyscale, each state can still be told apart |

### Logo

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-9 | The double arch replaces the "C" in the public navbar, the rail's drawer, sign-in, the offline page and emails | G4 | No "C" mark is left |
| FR-10 | The wordmark is "Commons" in Besley 600 beside the mark. The link is named "Commons home" | G4 | A screen reader says it once |
| FR-11 | Favicon: a single arch at 16 px, the double arch from 32 px | G4 | At 16 px the double arch's piers are under 2 px wide and blur; one arch reads |
| FR-12 | App icons 192 and 512, a maskable 512 with the mark in the middle 60%, an apple-touch icon at 180, a one-colour badge at 96 | G4 | Android's circle and squircle crops do not touch the mark |
| FR-13 | A social image, 1200 × 630, and correct titles and descriptions on every public page | G4 | The title is "Commons: decisions that know when they stop being right" and says nothing of open-source communities |
| FR-14 | The mark is one colour, ink on light and cream on dark. Never coral, outlined, rotated or dropped. Clear space is one pier's width. Smallest size 20 px wide, below which the single arch is used | G4 | In the design guide |

### Public pages

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-15 | The landing page has, in order: hero with the bridge, the example story, checked while you write (when live), the register (when live), the record kept together, five features, what we found in public projects (approved; names no project), the closing call and footer | G2 | With premises off, no link leads to `/premises`, and no section speaks of the register. There is no box for a repository. The hero's second button is "See how it works" |
| FR-16 | The hero's bridge starts whole, and the first reason gives way after 1.5 s unless the visitor has touched it. Selecting a pier drops or restores it. PostgreSQL's pier never drops | G2 | With reduced motion the dropped state shows at once |
| FR-17 | The story and sample results are labelled "Example" | G2 | |
| FR-18 | The navbar keeps every public link: Product, Decisions, Public Premises (when live), Security, Changelog, Roadmap, Developers (H7), GitHub, Sign in, Start a workspace. It hides while scrolling down and returns on scrolling up, as today (FR-38) | G6, G7 | All are reachable on a phone |
| FR-19 | Product pictures are retaken from the new app in both themes | G2 | No picture of the old look remains |
| FR-20 | All other public pages, sign-in included, get the same quality of design as the landing page, with their content kept | G1 | |
| FR-21 | The pages read in order without JavaScript | G5 | The bridge shows its dropped state |

### Scroll animation

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-38 | The scroll animation is preserved on every page that has it today: eased wheel scrolling on public pages and in the app; sections entering once; lists and grids entering one item after another; product pictures drifting; the navbar hiding and returning; headings arriving in phrases | G7 | `e2e/landing-motion.spec.ts` passes with the same timings as before the redesign: 560 ms for sections, 480 ms and 60 ms apart for items, 240 ms for the navbar, 24 px of drift |
| FR-39 | Every new landing section enters on scroll in the same way, and its lists follow one by one | G7 | A browser test scrolls to each section of the new page |
| FR-40 | What is on the first screen never waits to appear. What the keyboard or a link reaches shows at once. Without JavaScript or with reduced motion everything is simply there | G5, G7 | Existing tests |
| FR-41 | The bridge does not take part in scrolling: the wheel over it scrolls the page, and selecting a pier does not move the page | G2, G7 | Browser test with the pointer over the bridge |

### The app

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-22 | The rail is forest in both themes, 248 px, and can still be collapsed. The current page's row takes the page's colour and runs into it | G1 | "You are here" is also given by `aria-current` and weight |
| FR-23 | Every entry in the table below is present | G6 | |
| FR-24 | The top bar shows where you are, and the page's actions as underlined text; on phones extra actions go in a "More" menu | G1 | Existing actions keep their names |
| FR-25 | Home shows the greeting, Needs you, what you left off, and beside them what we rely on (Public Premises), decided this week, health and other workspaces | G6 | Every card on Home today has a place |
| FR-26 | A review on Home can be answered in place. After answering: "You approved this" and "Change my answer" | G1 | The second answer replaces the first |
| FR-27 | The decision record shows, in order: reopened band, title and status, what it rests on, why, what was turned down, the sections from H2 to H6; beside them objections, who agreed, details, links, history | G3, G6 | Each of today's panels is in the TDD's map |
| FR-28 | The discussion page is a plain thread with the proposal as a mint card in place, the reply box at the end, and decisions, people and files beside it | G1, G6 | |
| FR-29 | Dashboard pages use the full width. Running text stops at about 72 characters | G1 | At 1920 px no page has an empty right half |

### The bridge

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-30 | One pier for each reason, in order, with its text on a plaque. Arches span neighbours; the band above carries the decision's title | G3 | |
| FR-31 | None: a line "Nothing written down yet" with "Add a reason" for those who can. One: a pier under a flat beam. Two to four: one row. Five to ten: rows of at most four; on phones at most two | G3 | No sideways scrolling at 360 px |
| FR-32 | A failed reason's pier is coral, lower and tilted, says "No longer true" on its plaque, and the arch resting on it tilts | G3 | |
| FR-33 | Piers are buttons in a list. Selecting one shows its full text, state, note, when it was last checked and its premise if it has one | G3, G5 | The list has a name; each button says its text and state |
| FR-34 | The pier's plaque shows up to three lines; the rest is in the detail | G3 | A 500-character reason does not break the drawing |
| FR-35 | When a reason fails while the page is open, its pier drops once, and the state is announced politely | G3 | Works for private reasons too |
| FR-36 | At 200% text size and 400% zoom the drawing becomes the plain list | G5 | WCAG 1.4.4 and 1.4.10 |
| FR-37 | The drawing prints as the plain list | G3 | |

## Every entry in today's rail

| Today | In the new rail |
| --- | --- |
| Search or jump to (Ctrl K) | Top field, "Search or ask why" |
| Workspace switcher | Top, unchanged |
| Home, Inbox, Saved | First group |
| My tasks, My action items | First group |
| Scheduled, Why is this here? | First group, under "More" |
| Overview | The workspace's name, as the group's heading and link |
| Discussions, Decisions, Pages, Projects, Tasks | Workspace group |
| Reasons (Public Premises) | Workspace group, after Decisions |
| Cycles, Automations, Ask, Catch me up | Workspace group, under "More" |
| Page tree, Channels, Direct messages, Saved views | Their own groups, unchanged |
| Members, Settings, Teams (H7), Organization settings (H7) | Last group |
| Your workspaces, Create workspace | Last, unchanged |
| Collapse, account menu, guest navigation (H7) | Unchanged |

"More" is closed until a person opens it, remembers that, and opens by itself when the current page is inside it (changed in the review of #526, so the menu is as short as the mock-up's; it was open at first). Landmark names and link names stay exactly as they are, so people using a screen reader and the existing browser tests still find them. Only the order changes.

## Non-functional requirements

| ID | Requirement | Measure |
| --- | --- | --- |
| NFR-1 | WCAG 2.2 AA | axe on every listed page in both themes; a unit test for each pair in the TDD |
| NFR-2 | Works at 360, 768, 1280 and 1920 px | Pictures in the pull request |
| NFR-3 | Reduced motion removes all movement, by the system's setting and by Commons' own | Existing tests, extended to the bridge |
| NFR-4 | Landing: largest paint under 2.5 s, layout shift under 0.1, and no more script than today | Lighthouse, before and after |
| NFR-5 | Fonts: 2 files preloaded at most | Courier Prime is not preloaded |
| NFR-6 | Live updates keep working on every page touched | The existing two-browser tests pass unchanged |
| NFR-7 | No contrast is lost in forced colours mode | The piers keep an outline and their words |

## Out of scope

New navigation structure; moving pages; charts; custom workspace colours; animated logo; translated pages; redrawing the H7 pages beyond what they inherit.

## Traceability

| PRD goal | Requirements |
| --- | --- |
| G1 | FR-1 to FR-4, FR-20, FR-22, FR-24, FR-26, FR-28, FR-29 |
| G2 | FR-15 to FR-19 |
| G3 | FR-27, FR-30 to FR-37 |
| G4 | FR-9 to FR-14 |
| G5 | FR-5 to FR-8, FR-21, FR-33, FR-36, NFR-1, NFR-3, NFR-7 |
| G6 | FR-18, FR-23, FR-25, FR-27, FR-28 |
| G7 | FR-18, FR-38 to FR-41 |
