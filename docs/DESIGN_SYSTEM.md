# Commons design guide

Commons has one look: flat stone and forest colours, a slab serif for titles,
and one drawing, a bridge whose piers are the reasons a decision rests on. It
was decided in the arch redesign
([PRD, FRD and TDD](../apps/commons/documentation/projects/2027-01-01-arch-redesign/PRD.md)).
This guide says how to build with it.

Colours, type and corners are set in two files and nowhere else:

- `apps/commons/styles/globals.css`: every value, light in `:root` and dark in
  `[data-theme="dark"]`.
- `apps/commons/app/globals.css`: their Tailwind names.

`lib/ui-system.ts` maps Chakra to the same variables. Chakra's preflight stays
off. A page that needs its own colour is a mistake.

Two tests hold the rules. `components/theme/BrandTokens.test.tsx` checks every
value and every pair of colours for contrast, in both themes.
`components/theme/LookRules.test.tsx` checks every component and page for hex
colours, old fonts, glass, corners, small type and capitals set by hand. Its
`SHOWS_CODE` list names the places that show real code values: add yours there
only when a person copies the value or a machine reads it.

## Rules

1. **Colours come from tokens.** No hex value in a component, except the arch
   drawing (`components/arches`) and the logo (`components/brand`).
2. **Titles are Besley 500. Everything else is Libre Franklin. Code is Courier
   Prime.** No capitals or wide letter spacing set by hand, and no mono for
   labels.
3. **Corners are 2 px.** `rounded-sm`, or any named step: they are all 2 px.
   `rounded-full` is for avatars, count badges, switches and radio buttons. Never
   `rounded-[…]`.
4. **Flat.** No glass, blur, glow, tilt or drifting light. A layer that floats is
   solid with an edge.
5. **Nothing under 13 px.** `text-xs` is the floor.
6. **44 px on a touch screen, 36 px at least with a mouse,** for buttons and
   fields. In Tailwind: `pointer-coarse:min-h-11`.
7. **One focus ring:** 3 px, 2 px away, 3:1 or more against what is behind it.
8. **Colour is never the only sign.** A state also has a word, an icon or a
   shape. In greyscale each state can still be told apart.
9. **Coral is a fill with dark text.** It is never text and never the only sign.
10. **The scroll animation stays.** See "Motion".

## Colours

| Purpose | Tailwind names |
| --- | --- |
| Paper, the page | `bg-canvas` |
| Field, a raised surface | `bg-surface`, `bg-surface-subtle`, `bg-surface-hover`, `bg-surface-active` |
| Text: ink, soft, muted | `text-text-primary`, `text-text-secondary`, `text-text-muted` |
| Line, a hairline between things | `border-border`, `border-border-subtle` (the same colour) |
| Edge, the border of a control or a floating layer | `border-control-border` |
| Main action | `bg-brand-action`, `bg-brand-action-hover`, `bg-brand-action-active` with `text-on-brand-action` |
| Links | `text-brand-link`, `text-brand-link-hover` |
| Needs you | `bg-attention` with `text-on-attention`; `bg-attention-soft` with `text-attention-text` |
| Decision status | `bg-status-proposal`, `bg-status-decided`, `bg-status-replaced`, each with its `text-on-status-…` |
| Rail | `bg-sidebar`, `text-sidebar-text`, `text-sidebar-text-strong`, `text-sidebar-muted`, `bg-sidebar-hover`, `border-sidebar-line`; its search field: `bg-sidebar-field`, `text-sidebar-field-text`, `border-sidebar-field-line` |
| The current page in the rail | `railRow({ active: true })` in `components/shell/rail.ts` |
| The bridge (`components/arches`) | `bg-stone`, `bg-plaque`, `bg-pier-broken`, `bg-reveal` |
| Mint bands and cards | `bg-mint` with `text-on-mint`, and `text-gone-on-mint` for an answer that is no longer true |
| Live, callouts | `bg-live`, `bg-callout`, `border-callout-line` |
| Errors and results | `text-danger`, `bg-danger-action` with `text-on-danger-action`, `text-warning`, `text-success`, `text-info` |

- **Line or edge.** The line is about 1.6:1 on paper, so it is decoration. What a
  person must find to use, such as a field, a secondary button or a menu, has an
  edge, which is 3:1 or more.
- **The bridge, mint and coral are the same in light and dark.** Text on them is
  forest in both themes. Never put `text-text-…` or `text-brand-link` on them: in
  dark those are cream or mint and disappear.
- **The rail is forest in both themes.** Never put `text-brand-primary` or a
  `text-text-…` colour on it: they follow the theme and disappear. The current
  page's row is paper with ink; take a row's classes from `components/shell/rail.ts`.
- **`text-attention`** gives the readable companion colour, because coral is
  2.8:1 on paper. Write `text-attention-text` in new code.

## Focus

`:focus-visible` in `globals.css` draws the ring, and wins over utilities. Don't
add a ring to a component. The colour is `--focus-ring`: dark green on light,
mint on dark. A surface that is not paper names its own:

| On | Class | Ring |
| --- | --- | --- |
| A forest band or card | `on-forest` (`bg-sidebar` and `bg-auth-stage` have it) | mint |
| A coral band or card | `on-coral` | forest |
| A mint band or card | `on-mint` | forest |
| A panel opened from one of these | `canopy-panel` | the page's |

Put the class on the band, not on the button: the ring is drawn outside the
button, on the band.

**Form fields** (#193) never draw an outline. Focus is the field's border and a
solid ring around it, 3 px together, in the ring's colour; or the same on the
frame, for a field marked `canopy-inset` in a `canopy-field-frame`. Every select
gets the same arrow (`--select-chevron`), `0.85em` from the right with `2.6em`
kept free, so it scales with the field. Don't add outline or arrow styles to a
field. The arrow's colour is written inside an address, so it is changed by hand
when `--text-muted` changes; a test checks it.

## Type

| Use | Size / line | Weight, spacing | In code |
| --- | --- | --- | --- |
| Page title | 46 px, 34 on phones / 1.1 | 500, -.025em | `PageIntro`, or `type-canopy-title` with a size |
| Section title | 25 px / 1.25 | 500, -.01em | `type-section-title`, or `font-serif` with a size |
| Side section, card title | 21 px / 1.25 | 500, -.01em | `type-card-title` |
| Body | 16 px, 18 on public pages / 1.55 | 400 | the default |
| Label, button, menu row, table | 15 px / 1.45 | 600 for labels and buttons | `text-sm`, `type-canopy-label` |
| Small | 13 px / 1.45 | 400 or 600 | `text-xs` |
| Code | 15 px | 400 or 700 | `font-mono`, code only |

`font-serif` and `font-display` are both Besley, and take weight 500 by
themselves. Besley is wide: check the longest title at 360 px. Sizes are in rem,
so they follow the reader's text size and the compact density; `text-xs` stops at
13 px in both.

Two font files are preloaded, one each for Besley and Libre Franklin. Courier
Prime and the other alphabets load when a page uses them.

## Layers

| Class | Use |
| --- | --- |
| `glass-bar` | Bars on paper outside the app shell: paper with a line under it |
| `glass-float` | Menus, popovers, composers, action bars: a field with an edge |
| `glass-sheet` | Dialogs and the command palette |
| `canopy-scrim` | The layer behind a dialog, `--scrim`, with no blur |

The names are from the earlier look. They stay so that 20 files did not have to
change with the colours. `shadow-card` and `shadow-lift` are empty;
`shadow-float` is for what floats.

Everything that floats uses `components/ui/overlay.ts`: `floatPanelClasses`
(menus and popovers), `solidPanelClasses` (menus over the rail),
`palettePanelClasses`, `menuItemClasses` (one row), `scrimClasses`,
`dialogPanelClasses`, `dialogTitleClasses` and `overlayLabelClasses`. Dialogs
build on `components/common/Modal.tsx`, which handles focus, Escape, the scrim
and the phone's bottom sheet.

## Motion

**The scroll animation is part of the look. The author decided on 2027-01-01 that
it stays, with its timing.** Removing or retiming any of it needs their word.

| What | Where |
| --- | --- |
| Eased wheel scrolling (Lenis), public pages and the app | `components/common/SmoothScroll.tsx`, `html.lenis` |
| Sections enter once as they scroll in, 560 ms | `MotionRoot`, `data-reveal` |
| Lists and grids enter one item after another, 480 ms, 60 ms apart | `MotionRoot`, `data-reveal-stagger` |
| Product pictures drift, 24 px at most | `mk-parallax` |
| The navbar hides on the way down and returns on the way up, 240 ms | `mk-navbar` |
| Headings arrive in phrases | `TextReveal`, `text-reveal` |

`MotionRoot` staggers a list when all its items are `li`, or all are a `Card`
(`data-stagger-item`), or when it has `data-stagger`. **Give a new grid that is none
of these `data-stagger`**, or its items enter all at once. `data-stagger="none"`
keeps a part of the page out, as the landing page's bridge does.

A section or list enters when 15% of it is on screen, or when it fills 30% of the
screen. The second rule is for phones, where a long list can be many screens tall
and never show 15% of itself.

In the app: `canopy-rise`, `canopy-stagger` (40 ms steps), `canopy-lift` (a card
that opens something: 1 px up and a darker edge), `canopy-zoom`, `canopy-row`,
`canopy-grow`, `canopy-fade` and `canopy-pop` (anything that opens).

Nothing answers the pointer by tilting or glowing, and nothing runs by itself for
ever. Only `transform` and `opacity` animate. With reduced motion, from the system
or from Commons' own setting, everything is simply there.
`e2e/landing-motion.spec.ts` and `e2e/performance.spec.ts` check this.

## Lists of things to act on

Home shows the pattern (`components/home/styles.ts`): no boxes. Each row is a soft
line saying who and when, the title in Besley, the words themselves, and its
actions, with a line under it. One row at most is a coral band, and only for what
is due. Side sections have a `type-card-title` and rows under lines. Rows ask the
width of their column (`@container`), not of the window.

## Conversations

- A channel's or a person's name is the serif title, with the topic under it. The
  actions are underlined words (`textAction`), and the top bar names the section.
- Days and "New messages" are words on a line. Message text stops at 72 characters.
- A reply thread reads oldest first, with the newest just above the reply box.
- A framed field is `canopy-field-frame` on the frame and `canopy-inset` on the
  field. Attach files and the send buttons share one line at its foot.
- An empty list is `EmptyState`: words between lines, no box and no icon tile.

## Lists of items

Every list of things a person manages (members, tasks, pages, tokens, channels) is
a `DataTable` (`components/ui/DataTable.tsx`). Cards are never list items. Talk
(messages, replies, the Inbox, activity) and the reading of one record are not lists.

- One row an item, one line a row, all rows 56 px high. Nothing wraps: a long value
  ends with an ellipsis, and shows in full on hover and in "View details".
- The first column is the item's name (`RowTitle`) and takes the space that is left.
  The others have a `width`, and a `from`: how wide the list, not the window, must be
  to show them. On a phone that leaves the name, perhaps a state, and the menu.
  A fact that never needs a column takes `from: "details"`: it is only in "View details".
- A name that opens its item is a `RowLink` inside the `RowTitle`.
- Each row ends with its most used action as a button (`button`) and a menu
  (`actions`) with everything a person may do to it. In a list
  narrower than 672 px the button is its icon; on phones only the menu stays.
  Destructive actions come last. Leave out what this person may not do.
- An action that changes something opens its own dialog: `ActionModal`, with fields
  when it needs them, and a button that says what it does. Going somewhere or copying
  a link needs none. Never `window.confirm`, and never a field inside the row.
- A list in groups is one table a group, with `hideHeader` after the first.
- "Copy link" and what a list says after an action come from `useListNotice`; "Save for
  later" and its dialog from `useSaveAction` (both in `components/common`). A page, a
  decision and a discussion have their whole menu in `usePageRows`, `useDecisionRows` and
  `DiscussionTable`: use those wherever they are listed.
- A public list (the register of premises) is a plain server-rendered table with the same
  one-line rows. Its actions are links, so it works without JavaScript.
- Tests use `chooseRowAction`: `components/ui/rowMenu.testing.tsx` in component tests,
  `e2e/helpers/rowActions.ts` in the browser. Hidden columns are still in the page, so
  look for a value inside the details dialog, or take the `.first()`.

Tables that are data to read (a matrix, a chart's numbers) use `tableClasses.table` in a
`TableFrame`, which scrolls sideways. A code value in a cell also takes
`whitespace-nowrap`.

## The side menu and settings

- Every row of the side menu has its icon (`railIcon`), open or collapsed.
- Facts on one line go in `metaLine`, so a wrapped line never ends with a dot.
- Sections of one page have the same title style: `type-card-title` in settings.
- One line under the page header. The first list does not add a second.

## Public pages

Build a public page from the same parts as the others. They are in
`apps/commons/components/marketing/PublicPage.tsx` unless the table says otherwise.

| Part | Use |
| --- | --- |
| `PageHero` | The forest hero, in both themes. Give the title in the phrases it arrives in. It stands on `Viaduct`; `foot` replaces the bridge, and `foot={null}` leaves it out |
| `Opening` | The top of a section: title on the left, a few words on the right |
| `Closing` | The last call on the page. The footer joins on to it |
| `Card`, `Ticks`, `Band` (`landing.tsx`) | A hairline with a serif title, a list with checks, a forest section |
| `Viaduct`, `SpanBridge` (`components/arches`) | Still bridges, hidden from screen readers. In `SpanBridge`, stone is built and dashes are planned |
| `NoticePage` (`components/common`) | A page that says one thing: an invitation, an unsubscribe link, no network |
| `AuthLayout` (`components/auth`) | Sign-in and sign-up, with their extra steps |

Rows and columns are separated by lines, not boxes. Coral means that something gave
way, so no title has a coral word.

Home's figures about public projects come from `apps/commons/premises/examples.json`.
Change them there, and only after a person has checked them: a test makes sure that
they add up and that no project is named without its agreement.

Home's two sections about Public Premises (`components/marketing/premises/`) show
published facts only, and are not there while nothing is published. Never write a
fact, a number or a count into them: they take what `publishedPremises()` gives.

## Building blocks

In `apps/commons/components/ui/`: `Button` and `ButtonLink` (primary, secondary,
ghost, danger; `sm` for dense rows), `PageIntro` (the page header), `StatusPill`,
`CountBadge`, `LiveDot`, `SectionLabel`, `Kbd`, `Card`, `ContextPanel`,
`SegmentedControl`, `AvatarStack`, `TableFrame` and `tableClasses`. Use them
before writing new styles; add to them when a page needs something they lack.

`history-removed` and `history-added` mark what an edit removed and added:
line-through or underline as well as a tint, on `<del>` and `<ins>` with a
visually hidden "removed:" or "added:". `wordDiff` in `lib/word-diff.ts` computes
the parts (edit history, #201).

## Logo

The mark is the double arch, drawn by the author. Use `LogoMark`, `Logo` (mark
and wordmark) and `LogoLink` from `apps/commons/components/brand/`; never paste
the path.

- One colour: ink on light, cream on dark and forest. Never coral, outlined,
  rotated or dropped; only the piers of a bridge do that.
- Clear space on every side is one pier, an eighth of the mark's width.
- The smallest size is 20 px wide. Below that `LogoMark` draws the single arch.
- The wordmark is "Commons" in the title serif at 600. A link that holds it is
  named "Commons home", and a screen reader says it once.
- Every icon file is drawn from `components/brand/paths.ts` by
  `pnpm exec tsx scripts/make-icons.mjs` (in `apps/commons`). Raise `VERSION` in
  `public/sw.js` when an icon changes.
- Emails use `emailLogo` from `server/services/email/brand.ts`, a PNG, because
  mail clients drop SVG.

## Dashboard layout

Decided by the author on 2026-11-25, for every signed-in page (`/workspace/**`,
`/search`, `/saved`, `/settings/**` and any page added beside them).

1. **Full width.** A page uses all the space beside the rail: its outer container
   is `max-w-none`, never a page-level cap such as `max-w-2xl` or
   `mx-auto max-w-…`. Use the width the way Slack, Notion and GitHub do: columns,
   side panels, tables and split views. Running text stops at about 72 characters.
2. **The bar is Slack, Notion and GitHub.** Clear hierarchy, dense but calm
   surfaces, purposeful panels and toolbars, full empty, loading and error states,
   and the same quality on a phone and in dark mode.
3. **One header everywhere.** The top bar (breadcrumb left, actions right), then
   the page title in Besley and one plain line of facts. A label above the title
   is optional. Use `PageIntro`. `ShellBreadcrumb` names the place: the workspace,
   then the section. A new section is added to its list.
4. **Settings follow X's web settings.** A category list, with search and one line
   about each, beside the chosen category's grouped rows; deeper pages open inside
   that column, and a phone has one column. See the
   [dashboard redesign PRD](../apps/commons/documentation/projects/2026-11-25-dashboard-redesign/PRD.md).

5. **The side menu and top bar.** The menu is 248 px wide and the bar 81 px tall.
   Rows are text, 36 px tall (44 on touch), with a plain count, and the current
   one runs into the page. Icons show only when the menu is collapsed. Less used
   entries go in a `RailMore` group. Under 801 px a 60 px forest bar with Search
   and Menu stays in view, and the page's bar scrolls away.

Pages that still have a width cap are known debt. Don't copy their layout.

### The decision record

- Two columns from 1080 px: the decision (outcome, notices, what it rests on,
  why, what was turned down, the work) and, 306 px wide, what is around it (who
  objected, who agreed, history, details, related decisions). Below that, one
  column in the same order. Shared classes are in
  `components/decision/recordStyles.ts`. Sections set no margins of their own;
  the columns space them.
- What can be wrong comes right after the outcome: public premise notices first,
  then reasons that gave way, then the bridge. Commons does not watch or reopen
  decisions yet, so the bridge has no `band`.
- A reason you wrote is "Marked as holding", never "Still true". Only a public
  premise can say that.
- The top bar keeps Save and the main action; the rest is under "More". They stay
  on one row at every width. A dialog opened from the menu gives focus back to it.
- The decision list joins the record from 1600 px. Below that the record has the
  room, and "Back to decisions" keeps the filters.

### A discussion

- The title and who opened it, then two columns from 1080 px, as on the decision
  record: the thread, and decisions, people and files beside it.
- The thread is plain: each message under a line, with its name, its day and its
  words at 17 px. No avatars, no boxes, no hover colour. The first message is the
  discussion's own text. The reply box ends the thread; it does not float.
- A thread reads oldest first, nested replies too, so a new reply lands just above
  the box. The queries still give the newest page first; `CommentList` reverses
  them, and "Show earlier replies" stands above the oldest one loaded.
  `useScrollAnchor` keeps what is read, or the box being written in
  (`data-live-hold`), still on screen while replies arrive.
- An open proposal is a mint card (`ProposalCard`) under the message it was
  promoted from, or in the thread at the time it was made. Once decided, only a line on the
  message and the list beside the thread name it.
- A frame around a field and its buttons is `canopy-field-frame` with a
  `canopy-inset` field. `AttachmentComposer` takes the form's buttons as `actions`
  and puts them on one line with "Attach files".
- Words that act, such as Follow and Save in the top bar, use `textAction`
  (`components/ui/textAction.ts`).
- Columns inside a form follow the form's width (`@container`), not the window's:
  the same form opens in a page, a column and a dialog.

## Accessibility

`apps/commons/e2e/a11y.spec.ts` runs axe (WCAG 2.2 AA) on every page in light and
dark, in CI (#177). A new page joins its list. Every page has one `h1`, and
headings don't skip levels. In forced colours, fields draw an outline, because
shadows are dropped there.

## Still to come in the redesign

Until the sweep (B9), pages outside `components/ui` still
set some corners, small sizes and capitals by hand. Fix them where you are
working; don't copy them.
