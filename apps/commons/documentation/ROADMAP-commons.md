# Roadmap: Commons

## Horizons

The product vision (2026-11-23) organizes Commons into seven pillars (Home and navigation, Conversations, Decisions, Knowledge, Work, Intelligence, Platform) and seven horizons. A horizon ends when its gate is met, not on a date. Phase 0 (stabilize) is complete. The features of all seven horizons have shipped (H7 on 2027-01-01); each gate is still met by real use.

| Horizon | Goal | Projects | Gate |
| --- | --- | --- | --- |
| H1. Foundations and daily use | Make Commons findable and usable every day | [Event log, universal search and Cmd-K](./projects/2026-11-23-search-and-activity/PRD.md); [the new Home](./projects/2026-11-23-home/PRD.md) ("Needs you", workspace pulse, decided this week); [Markdown, reactions, follow and pin](./projects/2026-11-24-markdown-reactions-follow-pin/PRD.md); [decision reviews](./projects/2026-11-24-decision-reviews/PRD.md); [daily digest email](./projects/2026-11-24-daily-digest/PRD.md); [file uploads](./projects/2026-11-25-file-uploads/PRD.md); [invite links](./projects/2026-11-25-invite-links/PRD.md); [edit history on messages](./projects/2026-11-26-edit-history/PRD.md); [a full settings area in the pattern of X's web settings](./projects/2026-11-27-settings/PRD.md) (absorbs notification preferences; layout shipped in the redesign); [the dashboard redesign](./projects/2026-11-25-dashboard-redesign/PRD.md) (every signed-in page full width and redesigned to a Slack, Notion and GitHub level; see "Dashboard layout" in `docs/DESIGN_SYSTEM.md`); [live updates](./projects/2026-11-30-live-updates/PRD.md) (pulled forward from H3: every signed-in page updates without a refresh, and every later feature updates live by default); [sign up and sign in with Google and GitHub](./projects/2026-12-07-google-github-sign-in/PRD.md) (identity only, safe linking to existing accounts, connected accounts in Settings) | A test team of 3 to 5 people uses Commons daily for a week without moving threads back to chat |
| H2. Signature depth | Make decisions the reason to use Commons | [Signature depth](./projects/2026-12-15-signature-depth/PRD.md): promote to decision, open questions, recorded dissent, decision types and templates, options matrix, confidence, revisit dates and assumptions, outcome reviews, decision graph, timeline and health, saved views | Teams return to old decisions and use revisits; at least one decision is superseded through Commons |
| H3. Real time | Quick talk without another chat tool | [Real time](./projects/2026-12-30-real-time/PRD.md): channels, direct and group messages, presence and typing, polls (convertible into decisions), scheduled messages and reminders, slash commands, installable app with web push | Quick talk happens in Commons instead of a separate chat tool |
| H4. Knowledge | Write the specs that produce decisions | [Knowledge](./projects/2026-12-31-knowledge/PRD.md): pages, block editor (Tiptap), templates, backlinks, decision embeds, block comments, history, databases, collaborative editing, verified pages, meeting notes to decisions | Proposals are written in Commons instead of an external editor |
| H5. Work | Turn decisions into tracked work | [Work](./projects/2027-01-01-work/PRD.md): tasks from follow-ups, projects and boards, cycles, GitHub integration and "why is this here?", automations, ADR export | Follow-up work is tracked in Commons and links back to its decision |
| H6. Intelligence | Read the record so people do not have to | [Intelligence](./projects/2027-01-02-intelligence/PRD.md): catch me up, ask the workspace, draft a decision, contradiction and duplicate checks, smart digest, all with cited sources | People use the brief instead of scrolling back |
| H7. Enterprise | Meet a larger team's admin needs | [Enterprise](./projects/2027-01-03-enterprise/PRD.md): organizations and teams, granular permissions, guests, audit log, API and webhooks, imports, SSO and SCIM, export and retention | A team larger than 20 could adopt Commons |

## December 2026 plan

On 2026-12-15 the author set the goal of shipping the features of every horizon by 31 December 2026. To make that possible, each horizon from H2 on gets one PRD, one FRD and one TDD covering all of its features, approved in one sitting; each feature still ships as its own issue and pull request into `dev`, and each horizon ends with a release. Gates are about real use, so they are met after the features ship, not by the date.

| Dates | Work |
| --- | --- |
| 15 Dec | H1 release (after the Google, GitHub and Upstash variables are in Vercel); H2 PRD, FRD and TDD |
| 16 to 19 Dec | H2 Signature depth |
| 20 to 22 Dec | H3 Real time |
| 23 to 26 Dec | H4 Knowledge (collaborative editing last) |
| 27 to 28 Dec | H5 Work |
| 29 to 30 Dec | H6 Intelligence (needs a free AI model key from the author) |
| 31 Dec and spill | H7 Enterprise (SSO and SCIM most likely to spill into January) |

Each feature ships as a solid core slice; refinements that do not fit go to a January list in that horizon's TDD.

## Budget

Every horizon runs on free plans at test-team scale: PostgreSQL full-text search on Neon, Resend for email, Cloudflare R2 for files, Ably or Pusher for real time, Yjs over the existing Ably account and Postgres for collaborative editing (the H4 decision; Cloudflare Workers with Durable Objects stays an optional transport), and free model tiers behind the AI SDK for intelligence. Each project's PRD checks current free limits before work starts. Paid plans begin only when a trigger is reached; the first is Vercel Pro, required as soon as Commons charges customers (Vercel Hobby is non-commercial). Planning figures: $0 a month now, about $60 to $100 a month at first paying customers, about $150 to $300 a month at a few hundred active people.

## Brand

- An official Commons logo at an enterprise, top-tier standard: a mark and wordmark that work from a 16px favicon to a landing-page hero, in light and dark themes, built on the Commons palette (forest `#192D20`, cream `#EEE5D2`, coral `#CD6055`, mint `#9FD3B4`). Delivered as SVG with usage rules, then applied to the app, the landing page, the README and social cards.

## Beyond the current milestone

- Move notification delivery to a dedicated worker (Railway) once budget allows; Vercel Queues stays as the fallback.
- A transactional outbox if notification delivery needs a guarantee.
