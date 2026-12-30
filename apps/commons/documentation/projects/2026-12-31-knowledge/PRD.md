# PRD: Knowledge (Horizon 4)

Status: approved for build 2026-12-30 (decisions taken under the author's delegation) · Horizon 4 · Issue #352. FRD and TDD in this folder.

This is the third project written under the per-horizon process agreed on 2026-12-15: one PRD, one FRD and one TDD for the whole horizon (see "December 2026 plan" in `ROADMAP-commons.md`). H4 is built on 1 January 2027 by about twelve agents working in parallel, on top of H3's first row (its migration, live scope flag and live connection hook), so the TDD's delivery plan is shaped for that. Each feature still ships as its own issue and pull request into `dev`.

## Problem

Commons records what a team decided and why. But the thinking that comes before a decision, and the work that comes after it, is still written somewhere else:

- **Proposals are written in another editor.** A spec, an RFC or a one-pager starts in a document tool, gets reviewed there, and only its last line ("so we will do X") is typed into Commons. The reasoning, the comments and the alternatives that were weighed stay outside the record.
- **The link between a document and its decisions is manual.** When a spec produces three decisions, nothing connects them. A reader of the decision cannot find the spec; a reader of the spec cannot see which of its proposals were accepted, rejected or superseded.
- **Meeting notes die in a folder.** "We agreed to ship on Fridays" and "Ada to update the runbook by Monday" are typed into notes during the meeting and never become a decision or a follow-up anyone tracks.
- **Team knowledge goes stale silently.** An onboarding page or a runbook written a year ago looks as trustworthy as one written yesterday. Nobody owns it and nobody is asked to check it.
- **Structured lists live in spreadsheets.** Launch checklists, vendor comparisons and hiring pipelines need rows and columns, not prose, so they leave Commons too.
- **Writing together means sending a link to another tool.** Two people cannot draft a proposal at the same time in Commons today.

The H4 gate says it plainly: proposals are written in Commons instead of an external editor.

## Goals and non-goals

Goals:

1. A workspace has **pages**: nested documents in a sidebar tree, with an icon and a title, shared with the workspace (default), locked (everyone reads and comments, chosen people edit) or private (a personal draft until published).
2. Pages are written in a **block editor** (Tiptap, open-source extensions only): headings, lists, to-dos, quotes, callouts, code, tables, dividers, images and files, toggles, mentions and links to pages, decisions and discussions, with a `/` block menu, Markdown shortcuts and keyboard-only block moves.
3. **Templates**: built-in templates (Proposal, Meeting notes, Project spec, Retrospective, One-on-one, Weekly update) and workspace templates anyone can save from a page.
4. **Backlinks**: every page shows which pages link to it; every decision shows which pages it came from and which pages embed it.
5. **Decisions inside pages**: a **decision embed** block shows a decision's live status, outcome, owner and review progress; any selection in a page can be **proposed as a decision** in two clicks; every page shows **"Decisions from this page"**. This is Commons' edge over Notion: a document and the decisions it produced stay connected in both directions, live.
6. **Block comments**: comment on a selection or a block, reply, resolve and reopen, with mentions and notifications, without changing the document.
7. **History**: automatic and named versions, viewing a version, comparing it with the current page, and restoring it.
8. **Databases**: a page that is a table of rows with typed properties (text, number, select, multi-select, person, date, checkbox, URL and **decision**), with table and board views, filters and sorts; each row opens as a page.
9. **Collaborative editing**: several people edit the same page at the same time, see each other's cursors and who is here, and never lose an edit, at $0.
10. **Verified pages**: a page owner verifies a page for a period; the badge says who verified it and until when; when it expires the owner is asked to review it.
11. **Meeting notes to decisions**: in a meeting-notes page, decision lines become proposals and action items with an owner and a due date become tracked follow-ups that show in "Needs you" and on the decision they belong to.
12. Everything **updates live** without a refresh, works on phone, tablet and desktop in light and dark, meets WCAG 2.2 AA, and is in search, notifications, the activity feed (where it belongs), export and erasure.

Non-goals:

- **Not a Notion clone.** No public web publishing of pages, no page-level sharing outside the workspace (guests are H7), no synced blocks, no formulas, rollups or relations between databases, no calendar, timeline or gallery views, no page analytics, no AI writing (H6).
- No Tiptap Pro, Tiptap Cloud or any paid editor service; no new paid real-time service.
- No offline editing across reloads (privacy, as in H3: page content is not stored on the device). Edits made while briefly disconnected are kept in the open tab and synced on reconnect.
- No import from Notion, Google Docs or Confluence (January list, then H7 imports).
- No tasks product: action items from pages are the seed H5 turns into tasks.
- No email for page events beyond the existing digest.

## Users and jobs

- **A member writing a proposal** wants to start from a Proposal template, draft with a teammate at the same time, collect comments on specific paragraphs, and turn the asks at the bottom into decision proposals without retyping them.
- **A reviewer** wants to comment on the exact sentence they disagree with, see the comment resolved, and find the decision that came out of it.
- **A reader of a decision** wants to open the spec it came from and see which other pages reference it.
- **A meeting note-taker** wants to write notes as fast as they talk and, at the end, press one button to turn "Decided: …" lines into proposals and "@Ada … by Friday" lines into tracked follow-ups.
- **The owner of a runbook** wants it marked as verified until a date, and a nudge when it needs checking again; a newcomer wants to know which pages they can trust.
- **A lead tracking a launch** wants a table of items with owners, dates and statuses, and a board grouped by status, without leaving Commons.
- **A keyboard or screen-reader user** wants every block action (insert, move, turn into, comment, propose) reachable without a mouse, and teammates' presence described in text.
- **The author, operating Commons**, wants it to stay at $0, reuse Ably, Postgres, R2 and the existing patterns, and be testable in CI without third-party services.

## Scope

The eleven features, each a group of rows in the FRD:

| # | Feature | What ships |
| --- | --- | --- |
| 1 | Pages | Create, nest (up to 10 levels), reorder and move pages in a sidebar tree ("Pages" and "Private"); icon and title; access Workspace, Locked (with chosen editors) or Private; an owner per page; trash with restore and 30-day purge; a Pages browser with filters; save a page to Saved; pages in search and Cmd-K. |
| 2 | Block editor | Tiptap 3 with open-source (MIT) extensions: paragraphs, headings 1 to 3, bulleted, numbered and to-do lists, quote, callout, code block, divider, table, toggle, image and file (existing uploads), inline code, bold, italic, strike, highlight, links; `@` mentions, `[[` links to pages, decisions and discussions; `/` block menu; Markdown shortcuts and paste; block handle with Turn into, Duplicate, Move, Delete, Copy link; keyboard block moves; autosave with a visible save state. |
| 3 | Templates | Built-in templates (Proposal, Meeting notes, Project spec, Retrospective, One-on-one, Weekly update) and workspace templates saved from any page; "New page from template" and template chips on an empty page; `{{date}}` and `{{me}}` filled in at creation. |
| 4 | Backlinks | "Linked from" at the bottom of every page (pages that link to or embed it, filtered to what the reader can see); "Pages" on every decision record (the page it came from and pages that embed or link it). |
| 5 | Decisions in pages | A **decision embed** block (live card: question, type, status, outcome, owner, reviews, revisit date); inline decision chips; **Propose decision** from a selection or a block, with the page and quote as the source and an embed inserted in place; **Decisions from this page** with live statuses and a header count. |
| 6 | Block comments | Comment threads anchored to a selection or a block, highlighted in the page and listed in a side panel in document order; replies, edit, delete, resolve, reopen; mentions; detached threads keep their quote when the text is deleted; readers of locked pages can comment. |
| 7 | History | Automatic versions while a page is edited and named versions on demand; a version list with authors; view a version; compare with the current page (changed blocks with word changes); restore (the current page is kept as a version first). |
| 8 | Databases | Database pages with up to 30 typed properties (title, text, number, select, multi-select, person, date, checkbox, URL, decision, created time, last edited time); rows that open as pages; table view with inline editing, filters and sorts; board view grouped by a select, person or checkbox property; saved shared views; up to 1,000 rows. |
| 9 | Collaborative editing | Yjs documents in Tiptap's Collaboration extension, synced through Commons' own server and persisted in Postgres, relayed over the existing Ably account on short-lived page channels (encrypted end to end between server and browsers); named cursors and "who is here"; a working fallback over the local driver and polling. |
| 10 | Verified pages | Verify a page for 30, 90, 180 or 365 days or until a date (owner or managers); a badge with who and until when; "Needs review" from expiry, a notification and a "Needs you" item for the owner; filters in the browser and a search boost; "Needs an owner" when the owner leaves. |
| 11 | Meeting notes to decisions | A Meeting notes template (date, attendees, agenda, notes, decisions, action items); decision lines ("Decision:", "Decided:", "Agreed:" or a Decision block) and action items (to-dos with a person and a date chip) are detected; **From these notes** proposes the decisions (one by one or all, optionally asking attendees to review) and turns action items into tracked follow-ups: assigned, notified, in "Needs you" and "My action items", and listed on the decision they belong to. |

Across all features:

- **Permissions** are checked on the server for every action (FRD Permissions table). Private pages are visible only to their creator; managers cannot read other people's private pages.
- **Rate limits** on every new mutation with the shared limiter.
- **Activity events** for page creation, trash and restore, verification, named versions, database creation and decisions proposed from a page; never one per edit, and never for private pages.
- **Search** finds pages and database rows the searcher can see, verified pages ranked a little higher; Cmd-K opens pages.
- **Notifications** for mentions in pages and page comments, replies in your comment threads, action items assigned to you and verifications that need you, respecting notification kinds and workspace levels.
- **Live by default:** every new screen updates in all tabs and devices without a refresh; page content updates as teammates type.
- **Accessibility:** WCAG 2.2 AA in light and dark, phone (390 px), tablet (820 px) and desktop (1440 px).
- **Export and erasure**, **landing pages** (Features, Roadmap, Changelog at release) and **canvas Built boards** for the new screens.

Deferred (January list in the TDD): inline database views inside pages, relations and rollups, calendar and gallery views, CSV import, page covers, synced blocks, a table of contents rail, comment reactions, page-level reminders (H3 "Remind me" on pages), links from Markdown in discussions and decisions to pages counted as backlinks, workspace-wide Markdown export as a zip, Notion and Google Docs import, AI summaries of pages (H6), and an optional Cloudflare Durable Objects transport for collaborative editing if the Ably budget is ever close.

## Collaborative editing: the $0 choice

The roadmap's budget line planned Cloudflare Workers with Durable Objects for collaborative editing. H4 decides against adding a new service now:

- **Yjs** (MIT) is the CRDT; Tiptap's open-source **Collaboration** and **CollaborationCaret** extensions bind it to the editor. Edits merge without conflicts in any order, so the transport only has to deliver them eventually.
- **Commons' server is the only writer.** Browsers send their changes to a Commons endpoint that checks access, validates the change against the page schema, appends it to a Postgres log and compacts the log into a snapshot. Postgres stays the source of truth; nothing about a page lives only in a third-party service.
- **Ably relays changes** to the people who have that page open, on a page channel their token grants only while they can read the page. Payloads are encrypted with a per-page key derived on the server (AES-GCM), so Ably carries ciphertext. Cursor positions are published by the browsers themselves on that channel (they are ephemeral and harmless) and are encrypted the same way.
- **Solo editing costs no Ably messages:** a browser that sees nobody else on the page saves without asking for a relay.
- **Fallback:** without Ably (development, CI, or an outage) the same pages work through the local driver or by polling every few seconds; edits still merge.

Durable Objects would give lower latency (one WebSocket per page) but would add a Cloudflare account, a Worker deployment, a second auth path and a second store. It stays on the January list as an optional transport behind one setting, with the exact setup written in the TDD.

## Free plan limits checked (30 December 2026)

| Service | Free limit | H4 use at test-team scale (5 to 10 people, about 200 pages) | Headroom |
| --- | --- | --- | --- |
| Ably (live updates, page relay) | 6 million messages a month, 200 concurrent connections, 200 concurrent channels, 64 KB per message | Solo editing: none. Co-editing: about 30,000 messages per 30-minute three-person session (edits batched every 400 ms, cursors at most once a second); about 20 sessions a month is 600,000, on top of H3's 300,000 to 600,000 | Comfortable. One extra channel per open page (not per person), far under 200. Constants in the TDD lower the rates if needed |
| Neon (pages, update log, versions) | 0.5 GB storage | About 30 to 60 MB a year: compacted Yjs snapshots, update logs compacted every 100 changes, versions compressed and thinned | Fine for a year; watched in the devops checks |
| Cloudflare R2 (images and files in pages) | 10 GB storage, 1 million writes and 10 million reads a month | Existing uploads and quota per workspace | Unchanged pattern |
| Upstash Redis (rate limits, local driver) | 500,000 commands a month | About 50,000 extra commands a month | Comfortable |
| GitHub Actions (10-minute knowledge sweep) | Free for the public repository | 144 short runs a day | Comfortable |
| Vercel Hobby | Function invocations and duration within Hobby limits | One invocation per saved batch of edits (every 400 ms while co-editing, every 2 seconds alone) | Fine at test-team scale; the batching constants are the lever |

No new accounts, services or environment variables are needed. The page channel key is derived from the existing `JWT_SECRET`, the sweep reuses `DIGEST_RUN_SECRET`, and Ably is already configured.

## Success measures

- A member creates a page from the Proposal template, writes it with a teammate at the same time, and both see each other's text within 1 second (p95, browser test with the local driver) and the same final content after concurrent edits (convergence test with three simulated editors).
- A selection in a page becomes a decision proposal whose record links back to the page and quote; the page shows a live embed of it; finalizing the decision in another tab updates the embed without a refresh. Checked by a browser test.
- A meeting-notes page with two "Decided:" lines and three assigned action items becomes two proposals and three follow-ups in one action; assignees see them in "Needs you"; checking one off from "Needs you" ticks it in the page. Checked by real-database and browser tests.
- Backlinks list exactly the pages that link to a page and that the reader can see, including after edits and trash (real-database tests).
- A comment on a sentence stays attached to it after edits around it, and becomes detached (with its quote) when the sentence is deleted.
- Restoring a version makes every open copy of the page show the restored content, and the replaced content is itself a version.
- A database of 1,000 rows filters and sorts in under 300 ms on the server; two people editing different cells of one row both keep their change.
- A verified page shows "Needs review" on the day its verification ends and its owner gets one notification.
- Private pages never appear in search, backlinks, activity, notices on workspace channels or exports of anyone but their creator (real-database tests).
- New screens pass WCAG 2.2 AA in light and dark (the existing automated check), at phone, tablet and desktop widths.
- Running cost stays $0 and every editor package is MIT-licensed (a CI check).

## Constraints

- **Budget:** $0. New open-source libraries only: Tiptap 3 packages under MIT (`@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit` and the extensions listed in the TDD, including `@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-caret` and `@tiptap/y-tiptap`), `yjs`, `y-protocols` and `fractional-indexing` (all MIT). No Tiptap Pro registry, no Tiptap Cloud, no new paid plan.
- **Live updates stay content-free on workspace and user channels:** notices say what changed, never the content. Page content travels only on page channels, encrypted, to people who can read that page.
- **Postgres is the source of truth** for every page; the relay can be lost without losing an edit that the server acknowledged.
- **Data:** one additive migration (`20270101_knowledge`), after H3's `20261231_real_time`. Production migrations go through `migrate-production.yml` with the author's approval.
- **Permissions:** today's workspace roles plus page access; managers have no read bypass for private pages.
- **Accessibility:** WCAG 2.2 AA; the editor is a labelled multi-line text box; every block action has a keyboard path; presence and cursors are described in text, never by colour alone.
- **Process:** one issue and pull request per TDD row into `dev`, merged when all checks pass; live updates tested in each pull request.

## Risks and open questions

Product decisions were delegated by the author and are recorded here as **decided**.

- **Schedule (risk).** Eleven features in one build day across about twelve agents. Row 1 lands the schema, validators, the shared editor schema, the document store, stubs, live rules and slot lists first, so the other rows own separate files. What does not fit goes to the January list rather than slipping the horizon.
- **Depends on H3 row 1 (risk).** H4 row 1 builds on H3's migration, the private scope flag `s` and `useLiveConnection`. If H3 row 1 has not merged, H4 row 1 waits for it rather than duplicating it.
- **Pages, not discussions (decided).** Pages are a new kind of record beside discussions and decisions; discussions stay the place for threaded argument. A page can link to discussions, and "Start a page from a discussion" is on the January list.
- **Access model (decided).** Three levels: Workspace (every member edits; the default), Locked (every member reads and comments; the owner, chosen editors and managers edit) and Private (only the creator). Children of a private page are private to the same person. Page-level sharing with a subset of members for reading is not offered in H4 (H7 brings granular permissions).
- **Private pages and managers (decided).** Managers cannot read other members' private pages. When a member leaves a workspace their private pages there stay with them, unreadable, and come back if they rejoin; erasure deletes them.
- **Owner (decided).** Every page has an owner (the creator by default) who manages access and verification; owners and managers can hand ownership to another member.
- **Trash (decided).** Moving a page to the trash moves its children with it; any reader sees "This page is in the trash" on links and embeds; it is purged after 30 days or by its owner or a manager.
- **Collaborative editing transport (decided).** Yjs synced through Commons' server and Postgres, relayed over Ably page channels with server-derived AES-GCM encryption, polling fallback. Durable Objects deferred (see above).
- **Browsers publish cursors only (decided).** A browser may publish awareness (cursor, selection, name) on a page channel it can read; document changes go only through the server, and browsers ignore document changes that did not come from the server.
- **No device storage of page content (decided).** Unsaved changes live in the open tab; closing the tab with unsaved changes asks first.
- **Proposing from a page (decided).** Any reader of a page can propose a decision from it. The proposal's source is the page, the block and the quote; an embed of the new decision is inserted after the block by the server, so it works in locked pages and for people who cannot edit. Proposing from a private page warns that the decision and quote will be visible to the workspace; the link back opens only for the page's creator.
- **Decision embeds show the live record (decided).** An embed never copies the decision's text into the page; it renders the current record, so a superseded decision shows as superseded with a link to its replacement.
- **Comments do not change the document (decided).** Comment highlights are drawn from stored anchors, so readers of locked pages can comment, and history and diffs are not polluted by comment marks.
- **History (decided).** Automatic versions after each 10 minutes of editing and when an editing session ends; named versions on demand. Automatic versions are thinned (all from the last day, one a day for 30 days, one a week after); named versions are kept. Restoring is an edit like any other: it creates a "Before restore" version first and is visible to everyone live.
- **Databases (decided).** Full-page databases only in H4, up to 1,000 rows, 30 properties and 20 views; edits to different cells of a row never overwrite each other; the last write wins within one cell. Inline database views inside pages, relations, rollups, formulas and other views are on the January list.
- **Decision property (decided).** A database can have a Decision property; the cell shows the decision's live status. This makes a "Launch checklist" or "Vendor comparison" table point at the decisions behind each row.
- **Verification (decided).** Only the owner or a manager verifies. Edits do not remove verification; the badge says "Edited since verified" with a count of editors, so readers can judge. Verified pages rank slightly higher in search.
- **Meeting notes (decided).** Detection is deliberately simple and visible: lines starting with "Decision:", "Decided:" or "Agreed:" (English, case-insensitive) or a Decision block, and to-do items with a person mention (owner) and an optional date chip (due). Nothing is created without pressing a button in "From these notes". Proposals are never finalized automatically; attendees can be asked to review.
- **Action items are not tasks (decided).** An action item stays a to-do in the page; Commons tracks it (owner, due date, done) and lists it on the decision it belongs to and in "Needs you". H5 turns these into tasks.
- **Ably budget growth (risk).** Co-editing is the heaviest new use. The relay interval, the cursor interval and the solo rule are constants; the January Durable Objects transport is the next step, and Ably's paid plan is a cost trigger to raise with the author, not a silent change.
- **Editor accessibility (risk).** Rich editors are hard for screen readers. The TDD adds keyboard paths for every block action, announces collaborators joining and leaving politely, and tests with axe and keyboard-only Playwright flows.
- **Tiptap licences (risk).** Some Tiptap extensions were Pro in earlier versions. Only packages whose installed `package.json` says MIT are allowed; a CI check fails otherwise, and the block id and block handle features have in-repo fallbacks.
