# PRD: The arch redesign

Status: draft for the author's review, 2027-01-01 · Issue #457. FRD and TDD in this folder. Changed the same day: the author keeps the scroll animation, and the premise sections of the landing page follow the new direction of Public Premises. Companion project: `2027-01-01-public-premises`. Either can ship without the other.

Commons gets one look: flat stone and forest colours, a slab serif for titles, and one drawing, a bridge whose piers are the reasons a decision rests on. The author's five mock-ups (landing, premise page, Home, decision record, discussion) set the colours, type, spacing and copy. The double arch becomes the logo.

## Problem

- The landing page and the app do not look like the same product: glass, blur and a display serif outside; rounded cards and small mono labels inside.
- Nothing on screen shows what is different about Commons, that a decision stands on reasons and can lose one.
- There is no logo, only a "C" in a square. The browser tab still says "Open-source communities", which Commons no longer is.
- The author's standing rule asks for Slack, Notion and GitHub level pages that use the full width.

## Goals

- **G1.** One set of colours, type and shapes for about 70 pages, changed in one place.
- **G2.** The landing page says what Commons does in one sentence and shows it.
- **G3.** The decision record shows what it rests on, for any number of reasons.
- **G4.** The double-arch logo everywhere a mark appears.
- **G5.** WCAG 2.2 AA in light and dark, by keyboard, with reduced motion.
- **G6.** No feature, page or menu entry is lost.
- **G7.** Scrolling feels as it does today. The author wants the scroll animation kept.

**Non-goals:** new features (those are in Public Premises); a new navigation structure; a component library change; animated illustrations elsewhere; custom themes.

## Who it is for

| Who | Job |
| --- | --- |
| Visitor | Understand Commons in ten seconds and believe it. |
| Member | Find what needs them, read a decision, reply, without relearning the app. |
| Person using a keyboard, screen reader or zoom | Get the same information as the drawing gives. |
| Agents building next | One token file and one written guide, so new pages match. |

## Scope

| # | Feature | Goal |
| --- | --- | --- |
| 1 | New token values on the existing variables, three fonts, 2 px corners, no glass | G1 |
| 2 | Logo: component, wordmark, favicon, app icons, social image, email | G4 |
| 3 | Shared parts: buttons, fields, cards, pills, tabs, tables, dialogs, toasts | G1 |
| 4 | Landing page, and the public navbar and footer | G2 |
| 5 | The other public pages in the new look | G1 |
| 6 | The left rail and top bar | G1, G6 |
| 7 | Home | G1 |
| 8 | Decision record, with the arches | G3 |
| 9 | Discussion page | G1 |
| 10 | Everything else checked and corrected page by page; the design guide rewritten | G1, G5 |

**Launchable subset:** 1, 2, 3, 4, 6 and the checking part of 10. With only these, every page wears the new look and the landing page is new. Rows 7 to 9 improve three pages and can land one at a time afterwards. 5 is mostly inherited from 1.

## Decisions taken

| Question | Decision | Why |
| --- | --- | --- |
| How to change 70 pages in two days | Keep every variable name, change the values | Pages inherit it without edits |
| Green focus ring from the mock-ups | Dark green on light, mint on dark | The mock-up's ring is 2.4:1 on paper; 3:1 is the minimum |
| Coral | A fill with dark text, never text or the only sign | Coral on paper is 2.8:1 |
| Fonts | Besley (titles), Libre Franklin (everything else), Courier Prime (code), through `next/font` | The mock-ups' fonts; all three are under the Open Font License on Google Fonts |
| Small uppercase mono labels | Gone. Labels are Libre Franklin 600 in sentence case | The mock-ups have none; easier to read |
| Arches for many reasons | Rows of up to four piers, two on phones | Ten piers in one row cannot hold readable text |
| Reasons for screen readers | The piers are real buttons in a list, with their state in words | The drawing adds nothing a list does not say |
| Motion | The scroll animation stays (next row). One thing is added: a pier gives way. None of it with reduced motion | The author's decision, and the idea of the product |
| The rail's entries | All of today's, with the mock-up's look and grouping | The mock-up shows 12; the app has about 25 |
| Scroll animation | **Kept, restyled for the flat look:** smooth scrolling on public pages and in the app, sections that enter as you reach them, lists that follow one by one, product pictures that drift, the navbar that hides and returns, headings that arrive in phrases. Decided by the author on 2027-01-01 | Timing and feel do not change |
| Glass, blur, tilt and glow under the pointer, drifting lights | Removed | They answer the pointer or run by themselves, not the scroll, and belong to the glass look |
| Light and dark | Both, as today | The mock-ups define both |

## What the mock-ups show that we change

| Mock-up | Ships as | Why |
| --- | --- | --- |
| Focus ring `#6FAE8A` on light | `#255A3A`; on coral `#192D20`; on forest `#9FD3B4` | Contrast |
| Landing focus ring on the forest section | `#9FD3B4` | It was forest on forest, so invisible |
| Form border `line` | `edge` | 1.6:1 is too faint for a field |
| "Undo" after Approve on Home | "Change my answer" | Reviews have no withdraw; a second answer already works |
| "She" for Ada | Names | We don't know people's pronouns, and the app never will |
| "My work" | "My tasks" and "My action items" stay as two | They are two pages |
| Record without the decisions list beside it | The list stays on screens of 1,600 px and up | The record needs the width for its own side column |
| "13 of 14 reasons still hold" | "13 of 14 reasons are marked as holding" | Nobody checks private reasons |
| "Commons opens an issue that points at the line", "Thousands of teams" | See the Public Premises PRD | Not true |
| The story's people and teams | Labelled "Example" | Invented |

## Order with Public Premises

B4 builds the landing page without any Public Premises section: hero, story, "kept together", five features, closing call. B10 adds two sections when the first release of Public Premises is live: "Some reasons are out of date before you finish writing" and "Your reasons are not only yours". A third, "What did you decide that is no longer true?", now shows what our test of 20 public projects found, and is approved by the author, naming no project. Its numbers were corrected afterwards (5 projects, 2 decisions) and were approved by the author on 2027-01-01. It does not need the register, so it can go live before the other two. The box for pasting a repository is gone. The copy is in the TDD.

## Constraints

- H7 is editing the navigation, decision record, settings and public pages now. Tokens, logo and landing do not collide with it and start today. The rail, the record and the page sweep wait.
- $0. No new service. Fonts are served from our own domain by `next/font`.
- Colours and type change only in the token file. A page that needs its own colour is a mistake.

## Success measures

- Every text and control pair in the TDD's table passes AA, by a test.
- axe finds no new problem on any page listed in `e2e/a11y.spec.ts`, in both themes.
- Landing page: largest paint under 2.5 s on a mid-range phone; no more JavaScript than today.
- Every entry in the FRD's navigation table is reachable by keyboard, on a phone too.
- A person can say what Commons does after ten seconds on the landing page (the author asks three people).

## Risks

| Risk | Answer |
| --- | --- |
| Removing glass silently stops the lists from entering one by one, since today's code finds them by the `glass` class | An explicit attribute, and a browser test |
| Besley is wider than Instrument Serif, so titles wrap or overflow | Title sizes drop; the sweep checks the longest titles at 360 px |
| Tests that look for the old landing page | Listed in the TDD; they change with the page |
| H7 pages added after the tokens | They use the same variables, so they inherit the look; the sweep runs last |
| Half the app in each look | The tokens, fonts and corners land in one pull request |
| Two days | The subset above is complete by itself |
