# Commons Spec Map

Where to find each document about Commons. Product and architecture documents live here, next to the app; repository-wide how-tos live in [`docs/`](../../../docs).

## Product

- [PRODUCT-commons.md](./PRODUCT-commons.md) — vision, core values, constraints, out of scope
- [ROADMAP-commons.md](./ROADMAP-commons.md) — phases, projects and gates

## Architecture

- [ARCHITECTURE-commons.md](./ARCHITECTURE-commons.md) — system boundary and the subdomains used in pull request titles

## Investigations and issues

Dated documents named `YYYY-MM-DD-<investigation|issue|incident>-<topic>.md`:

- [2026-11-19-investigation-codebase-audit.md](./2026-11-19-investigation-codebase-audit.md)

## Projects

Multi-pull-request work lives in `projects/YYYY-MM-DD-<name>/`. Since 2026-11-30 each project has a `PRD.md` (product), an `FRD.md` (requirements with stable IDs such as `FR-1`, `NFR-1`, and acceptance criteria) and a `TDD.md` (Technical Design Document with the delivery plan); earlier projects have a `PRD.md` only.

- [2026-11-23 Event log, universal search and Cmd-K](./projects/2026-11-23-search-and-activity/PRD.md) — Horizon 1, delivered: event log #78, recent activity #79, search index #80, search page #81, Cmd-K palette #82, live palette results (this project's last pull request); released in #116.
- [2026-11-24 Markdown, reactions, follow and pin](./projects/2026-11-24-markdown-reactions-follow-pin/PRD.md) — Horizon 1, delivered: PRD #118, Markdown #124, reactions #125, follow and mute #126, pinned replies #127, saved items #129; released in #130.
- [2026-11-24 The daily digest email](./projects/2026-11-24-daily-digest/PRD.md) — Horizon 1, delivered: PRD #135, builder and preview #139, daily sending #140, preferences and unsubscribe (this project's last pull request).
- [2026-11-23 The new Home](./projects/2026-11-23-home/PRD.md) — Horizon 1, delivered: needs you #93, pulse #94, decided this week #95, Home page #96, pulse time-zone fix #98, workspace cards #99, first run and create dialog #100; released in #101.
- [2026-11-25 File uploads](./projects/2026-11-25-file-uploads/PRD.md) — Horizon 1, delivered: PRD #144, private storage in R2 #148, discussions and replies #149, decisions and counts #150; released in #151.
- [2026-11-25 Invite links](./projects/2026-11-25-invite-links/PRD.md) — Horizon 1, delivered: PRD #154, service and tests #158, Members page #159, join page (this project's last pull request).
- [2026-11-25 The dashboard redesign ("Canopy")](./projects/2026-11-25-dashboard-redesign/PRD.md) — Horizon 1, delivered: PRD #165, tokens #178, shell #179, overlays #180, Home #182 and #183, discussions #184 and #185, decisions #187 to #189, workspace #190 and #191, search and saved #192, form fields #194, settings layout #195, accessibility audit #197.
- [2026-11-26 Edit history on messages](./projects/2026-11-26-edit-history/PRD.md) — Horizon 1, delivered: PRD #202, revisions and history endpoints #203, history dialog (this project's last pull request).
- [2026-11-27 Settings](./projects/2026-11-27-settings/PRD.md) — Horizon 1, planned: PRD #206, then #207 to #215.
- [2026-11-30 Live updates](./projects/2026-11-30-live-updates/PRD.md) — pulled forward from Horizon 3 into Horizon 1: every signed-in page shows teammates' changes without a refresh, and every later feature updates live by default. Delivered: PRD #254, FRD #256, TDD #258; publish #267, connect #268, discussion #269, Ably device library for MAU accounts #271, lists #272, decision #274, members and access #275, account and search #276, live by default (this project's last pull request). Every later feature updates live (checklist in the PR template).
- [2026-12-02 Landing motion](./projects/2026-12-02-landing-motion/PRD.md) — the landing pages gain scroll entrances, hover responses and more liquid glass; eased scrolling in the app and on the landing pages; a pointer cursor on every button; a navbar that hides on scroll down and returns on scroll up, always on glass. PRD #285, FRD and TDD #291.
- [2026-12-07 Google and GitHub sign-in](./projects/2026-12-07-google-github-sign-in/PRD.md) — sign up and sign in with Google or GitHub (identity only), safe linking to existing accounts, connected accounts and "add a password" in Settings, two-step and the security log for provider sign-ins. PRD #309, approved 2026-12-07 (Horizon 1); FRD and TDD #312, approved 2026-12-07; issues #313 to #317.
- [2026-12-15 Signature depth (H2)](./projects/2026-12-15-signature-depth/PRD.md) — all twelve Horizon 2 features in one PRD, FRD and TDD: promote to decision, open questions, recorded dissent, decision types and templates, options matrix, confidence and reversibility, revisit dates and assumptions, outcome reviews, decision graph, timeline, health and saved views. PRD, FRD and TDD #326 (issue #325), approved for build 2026-12-29 under the author's delegation; nine PR rows.
- [2026-12-30 Real time (H3)](./projects/2026-12-30-real-time/PRD.md) — all seven Horizon 3 features in one PRD, FRD and TDD: channels, direct and group messages, presence and typing, polls (convertible into decisions), scheduled messages and reminders (QStash with a 5-minute GitHub Actions sweep), slash commands, and the installable app with web push. Every message can be promoted to a decision. PRD, FRD and TDD (issue #340), approved for build 2026-12-30 under the author's delegation; ten PR rows.
- [2026-12-31 Knowledge (H4)](./projects/2026-12-31-knowledge/PRD.md) — all eleven Horizon 4 features in one PRD, FRD and TDD: pages, the Tiptap block editor (open-source extensions only), templates, backlinks, decision embeds and "Decisions from this page", block comments, history, databases, collaborative editing (Yjs through Commons' server and Postgres, relayed encrypted over Ably, polling fallback), verified pages, and meeting notes to decisions with tracked action items. PRD, FRD and TDD (issue #352), approved for build 2026-12-30 under the author's delegation; twelve PR rows.
- [2027-01-01 Work (H5)](./projects/2027-01-01-work/PRD.md) — all seven Horizon 5 features in one PRD, FRD and TDD: tasks that name the decision they serve (keys, My tasks, comments, history), tasks from follow-ups, action items, messages and comments with a Delivery section and "Delivered" on every decision, projects and boards, cycles whose reports measure decision throughput, a free GitHub App (verified webhooks, links from task keys and decision links, manual links without the App) with "Why is this here?", a safe in-process automation engine, and ADR export (Markdown, zip, pull request). PRD, FRD and TDD (issue #375), approved for build 2026-12-31 under the author's delegation; eleven PR rows; the GitHub App and its six environment variables are optional setup for the author.
- [2027-01-02 Intelligence (H6)](./projects/2027-01-02-intelligence/PRD.md) — all five Horizon 6 features in one PRD, FRD and TDD: Catch me up since your last visit across decisions, discussions, channels and pages; Ask the workspace with cited answers grounded in decisions (who decided what, when, why, with dissent, and whether it was replaced); Draft a decision from a discussion, thread or page; duplicate and contradiction checks on propose and finalize; and "In brief" in the daily digest. Gemini Flash-Lite on the free tier through the AI SDK, PostgreSQL full-text retrieval over only what the asker can read (no embeddings), citations or nothing, quotas, AI off by default per workspace with a disclosure of Google's free-tier terms, and no private sources sent on free terms. PRD, FRD and TDD (issue #408), approved for build 2026-12-31 under the author's delegation; eight PR rows; no new setup required (the key is already in Vercel Production).
- [2027-01-03 Enterprise (H7)](./projects/2027-01-03-enterprise/PRD.md) — all ten Horizon 7 features in one PRD, FRD and TDD: teams (mentions, channel access, owning teams), roles and permissions (thirteen capabilities with grants, team-scoped finalize, and the authority recorded on every finalize), guests with per-item access that fails closed, an audit log of activity and admin events with "via" (app, API, SCIM, import) and CSV and JSON export, a public REST API with hashed personal and workspace tokens, signed and retried webhooks with SSRF protection, imports from Markdown, CSV and Notion, single sign-on with OpenID Connect (tested with Okta) and Require SSO, SCIM 2.0 Users, and message and audit retention with whole-workspace export. The workspace is the organization in H7; SAML, SCIM Groups and multi-workspace organizations are on the January list. PRD, FRD and TDD (issue #436), approved for build 2026-12-31 under the author's delegation; twelve PR rows; no required setup (`SECRETS_ENCRYPTION_KEY` recommended, a free Okta account optional).
- [2026-11-24 Decision reviews](./projects/2026-11-24-decision-reviews/PRD.md) — Horizon 1, delivered: PRD #106, reviewers and answers #111 (the migration), resets and the finalize gate #112, Review section #113, notifications, Home, lists and activity (this project's last pull request).

## Operations

- [Development setup, CI and notification delivery](../../../docs/DEVELOPMENT.md)
- [Deployment](../../../docs/DEPLOYMENT.md)
- [How to work with Git & GitHub](../../../docs/how-to-work-with-git-github.md)
- [How to finish a pull request](../../../docs/how-to-finish-pr.md)
- [How to do DevOps on Vercel](../../../docs/how-to-do-devops.md)
- [How to add an entity](../../../docs/how-to-add-an-entity.md)
- Agent skills, commands and hooks: [`CLAUDE.md`](../../../CLAUDE.md) and `.claude/`

## Design

- [Design system](../../../docs/DESIGN_SYSTEM.md)
- [Marketing architecture](../../../docs/MARKETING_ARCHITECTURE.md)
