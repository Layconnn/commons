# PRD: Enterprise (Horizon 7)

Status: approved for build 2026-12-31 (decisions taken under the author's delegation) · Horizon 7 · Issue #436. FRD and TDD in this folder.

This is the sixth project written under the per-horizon process agreed on 2026-12-15: one PRD, one FRD and one TDD for the whole horizon (see "December 2026 plan" in `ROADMAP-commons.md`). H7 is the widest horizon and is built by 3 January 2027 by about twelve agents working in parallel, so every feature is a solid core slice, refinements go to the TDD's January list, and the TDD's delivery plan is shaped for parallel work. Each feature still ships as its own issue and pull request into `dev`.

## Problem

H1 to H6 made Commons a place where a team of 3 to 10 people talks, decides, writes, delivers and reads its record. A team larger than 20, or a company with an admin, cannot adopt it yet:

- **No structure inside a workspace.** Everyone is "a member". There is no way to say "the platform team", mention them, give them a channel, or see what they own. At 40 people, @-mentioning eight names one by one is how decisions miss the people they affect.
- **Three roles are too coarse.** Today only managers (owners and admins) finalize decisions, and every member can create everything else. A larger team wants "the architecture group finalizes technical decisions" or "only admins create pages at the top level", without making everyone an admin.
- **Outsiders cannot be let in safely.** A contractor, a client or an auditor either becomes a full member (sees everything) or works outside Commons. There is no way to share one channel, one page or one decision.
- **Admins cannot answer "who did what".** The activity feed is for members and the security log is per person. There is no admin view that says who changed a role, who created an access token, who finalized a decision and under what authority, filterable and exportable for a review.
- **Commons is closed to other tools.** There is no API, no token, no webhook. Teams cannot pull decisions into a dashboard, open a discussion from CI, or post to their own system when a decision is finalized.
- **Moving in is manual.** Teams arrive with years of Notion pages, Markdown files and spreadsheets. Copying them page by page is why they stay where they are.
- **Identity is per person.** IT cannot require company sign-in, cannot add people when they join the company or remove them on their last day. Offboarding is somebody remembering to click "Remove".
- **Data cannot be governed.** Chat history is kept forever whether a team wants that or not, and there is no way for an owner to take the whole workspace out.

The H7 gate says it plainly: a team larger than 20 could adopt Commons.

## Goals and non-goals

Goals:

1. **Teams**: groups inside a workspace with a name and a handle (`@platform`), members and leads, used for **mentions** (one handle notifies the team), **access** (add a team to a channel and its members join, now and later) and **assignment** (a decision or task has an owning team), with a team page that shows what the team owns.
2. **Roles and permissions**: a small, explainable capability model on top of today's roles. Thirteen named capabilities (for example "Finalize decisions", "Invite people", "View the audit log") each with a lowest role that has it, and grants to teams or people. The workspace owner tunes it within safe bounds; every check is enforced on the server by the existing permission helpers; and **every finalized decision records the authority it was decided under**.
3. **Guests**: people from outside the workspace with access to chosen channels, pages and decisions only, invited with an optional end date, labelled "Guest" wherever their name appears, and unable to see anything they were not given. Guest access **fails closed**: anything not explicitly built for guests refuses them.
4. **Audit log**: an admin view of everything that happened in the workspace (the activity record plus new admin events such as role changes, grants, tokens, webhooks, imports, sign-in settings and exports), with the actor's role at the time and how they acted (app, API token, SCIM, import), filterable by person, team, area, item and date, exportable as CSV and JSON, and live.
5. **API and webhooks**: a public REST API (`/api/v1`) with **personal tokens** (act as you, with your permissions) and **workspace tokens** (read-only, for dashboards and audits), scoped, hashed at rest, expiring and rate limited, described by an OpenAPI document; and **outgoing webhooks** for workspace events, signed, retried with backoff, protected against internal addresses, with a delivery log and redelivery.
6. **Imports**: bring in Markdown files, CSV files and a **Notion export**, previewed before anything is written, attributed to the importer, and undoable for 7 days.
7. **Single sign-on and SCIM**: a workspace verifies its email domain, connects one **OpenID Connect** identity provider (tested with Okta), lets people sign in with it, and can **require** it for everyone at that domain; and a **SCIM 2.0 Users** endpoint with a bearer token lets the identity provider add, update and deactivate people automatically.
8. **Data retention and workspace export**: an owner chooses how long chat messages are kept (decisions and their reasons are never deleted by retention), how long admin audit events are kept, and can export the whole workspace as one zip.
9. Everything **updates live** without a refresh, works on phone, tablet and desktop in light and dark, meets WCAG 2.2 AA, and is covered by account export and erasure.

Non-goals (and why):

- **SAML in H7.** OpenID Connect covers Okta, Microsoft Entra ID, Google Workspace, Auth0, OneLogin, JumpCloud and Keycloak, all of which also speak SAML; one protocol done carefully beats two done quickly. SAML is first on the January list.
- **SCIM Groups.** SCIM Users only. Mapping identity-provider groups to Commons teams is on the January list.
- **Multi-workspace organizations.** In H7 **the workspace is the organization**: one tenant, one set of verified domains, one SSO connection, one audit log, one policy. A company with several workspaces configures each. Grouping workspaces under one organization with shared admins and billing comes with billing (January list), and the data model leaves room for it.
- **Custom roles with free-form permissions.** Thirteen named capabilities with grants, not a permission editor with a hundred checkboxes. Admins of a 30-person team must be able to explain the policy in one screen.
- **Legal hold, eDiscovery and compliance exports of private conversations.** Workspace export leaves out private channels, direct messages and private pages, which belong to the people in them; account export (H1) covers each person's own.
- **Billing, seat counts, invoices**: not in H7 (Commons does not charge yet).
- **Slack import, Confluence import, Google Docs import**: January list. **Importing files and images** from a Notion export: January list (H7 imports text, structure and tables).
- **Write API for pages, channels and tasks**: H7's API writes discussions, replies and decision proposals only (the record that matters); reads cover the rest. More writes are on the January list.
- **Inbound webhooks or an app marketplace**: not in H7.
- **An IP allow-list, session length policies, device management**: January list.

## Users and jobs

- **A workspace owner at a 35-person company** wants to require company sign-in, have people appear when IT adds them and disappear on their last day, decide who may finalize decisions, and keep chat for a year while decisions stay forever.
- **An admin preparing a quarterly access review** wants one page that answers "who changed roles, who has tokens, which guests can see what, who finalized which decision under which authority", exported as CSV for the auditor.
- **A team lead** wants `@platform` to reach the six people on the platform team, a private channel that follows team membership, and a team page that shows the decisions and tasks the team owns.
- **A member** wants to know what they can do and why ("You can finalize decisions owned by the Architecture team"), and to create a personal token so their script can open a discussion.
- **A guest (contractor or client)** wants to read the one decision and post in the one channel they were invited to, without seeing the rest of the company, and to be clearly labelled so nobody mistakes them for staff.
- **An engineer wiring Commons into their tools** wants a documented REST API with predictable pagination and errors, and webhooks they can verify, so finalizing a decision can trigger a deploy note or a ticket.
- **A team moving from Notion** wants to bring their pages and databases in one go, see what will be created first, and undo it if it went wrong.
- **An IT administrator** wants to connect Okta with values they already know (issuer, client id, secret), test it before turning it on, and point Okta's provisioning at a SCIM URL with a token.
- **A keyboard or screen-reader user** wants every admin table, filter and dialog usable without a pointer, with changes announced.
- **The author, operating Commons**, wants all of this at $0 on free tiers, no required new secret, every optional feature to say plainly when it is not set up, and tests that do not depend on a real identity provider.

## Scope

Ten features plus their foundation, each a group of rows in the FRD:

| # | Feature | What ships |
| --- | --- | --- |
| 0 | Foundation | One additive migration; the **Organization** settings group in workspace settings (Teams, Permissions, Guests, Audit log, API, Webhooks, Imports, Domains and SSO, SCIM, Data); the capability model and its loader inside the existing `requireWorkspaceAction`; guest access that fails closed across every existing query; the admin audit writer; how an action was made (app, API, SCIM, import, automation) carried to activity and audit; a small sealing helper for stored secrets; the enterprise sweep (a route and a scheduled workflow on the existing secret). |
| 1 | Teams | Create, rename and archive teams with a handle; members and leads; `@handle` mentions in discussions, replies, messages, pages and task descriptions; add a team to a channel (members join now and when they join the team, and leave with it); an owning team on decisions and tasks, with filters; a team directory and a team page (members, decisions, open tasks, channels); team activity in the feed. |
| 2 | Roles and permissions | Thirteen capabilities with today's behaviour as the default; the owner sets each capability's lowest role within bounds; grants to teams and people (for "Finalize decisions", a grant can be limited to the team's own decisions); a Permissions page with a plain matrix, grants and "What can this person do?"; enforcement on the server; the authority behind each finalize recorded on the decision and in activity. |
| 3 | Guests | Invite a guest by email or username with one or more grants (channel: read and post; page: read or comment; decision: read, react and record dissent) and an optional end date; a "Shared with you" home for guests; "Guest" labels everywhere names appear; promote, extend, change grants or remove; expiry reminders and automatic removal; a Guests page for admins. |
| 4 | Audit log | An admin page listing activity and admin events newest first with actor, role at the time, how (app, API token, SCIM, import, automation, system), the action, the item, and for admin events IP and device; filters by person, team, area, action, item, how and date; CSV and JSON export (large exports run in the background); admin audit retention; live new-entry notice. |
| 5 | API | Personal tokens (scopes `read`, `discussions:write`, `decisions:write`), workspace tokens (scopes `read`, `audit:read`), shown once, hashed at rest, expiring, with last use; REST endpoints for the viewer, workspaces, members, teams, decisions (list, read, propose), discussions (list, read, create, reply), pages (list, read as Markdown), tasks (list, read), activity and audit; cursor pagination, one error format, rate limits with headers; an OpenAPI 3.1 document and a Developers page. |
| 6 | Webhooks | Endpoints per workspace (HTTPS URL, chosen events or all), a catalog of about 30 events from the activity record, content-free payloads (ids, titles, links, never bodies), an HMAC-SHA256 signature with a timestamp, secret rotation with a 24-hour overlap, delivery on commit with retries over about 18 hours, refusal of internal addresses, a 30-day delivery log with redelivery and a test ping, and automatic disabling after repeated failures with a notice. |
| 7 | Imports | An Imports page; Markdown files or a zip of folders into pages (tree kept, links between files rewritten); CSV into a database or into tasks (columns mapped); a Notion "Markdown & CSV" export into pages and databases (tree, links and tables kept; files and images noted, not copied); a preview with counts and warnings; batched, resumable progress; "Imported from Notion by Ada" on every item; undo for 7 days. |
| 8 | Single sign-on | Verified domains (DNS TXT); one OpenID Connect connection per workspace (issuer, client id, secret; discovery checked); a required test sign-in before it can be turned on; "Continue with SSO" on the sign-in page; just-in-time accounts for new people; safe linking for existing accounts (proved once, as in H1); "Require SSO" for members at verified domains (the owner keeps a way in); SSO in the security log and the audit log. |
| 9 | SCIM | A SCIM 2.0 endpoint (`/api/scim/v2`) with discovery documents and Users (list with `filter`, read, create, replace, patch, delete), bearer tokens per workspace (hashed, shown once), deactivation that removes the person from the workspace and ends their sessions, managed accounts closed when they belong nowhere, every operation in the audit log. |
| 10 | Data retention and export | Message retention (forever, 30, 90, 365 or 730 days) for channels, direct and group messages, with a 7-day notice and decision sources kept; admin audit retention (1 or 2 years); a daily retention run with counts in the audit log; a whole-workspace export (zip of JSON, Markdown and CSV) built in the background, stored 7 days, with a notification when ready. |

Across all features:

- **Permissions** are checked on the server for every request (FRD Permissions table) through the existing helpers: `requireWorkspaceAction` gains the capability model, and guests are refused by every check that is not explicitly guest-aware.
- **Rate limits** on every new mutation with the shared limiter; API, webhook, SCIM and SSO limits on top.
- **Activity events** for what members should see (teams, guests joining and leaving, imports), **admin audit events** for what only admins should see (grants, tokens, webhooks, SSO, SCIM, retention, exports).
- **Notifications:** five new kinds (added to a team, guest access ending, webhook turned off, export ready, import finished) and team mentions through the existing MENTION kind.
- **Live by default:** every new screen updates in all tabs and devices without a refresh.
- **Accessibility:** WCAG 2.2 AA in light and dark, phone (390 px), tablet (820 px) and desktop (1440 px).
- **Export and erasure**, **landing pages** (Features, Security, Developers, Roadmap, Changelog at release) and **canvas Built boards** for the new screens.

Deferred to the January list (TDD): SAML, SCIM Groups to teams, multi-workspace organizations and billing, Slack and Confluence import, files and images in imports, more API writes, a tamper-evident hash chain over the audit log, page access by team, team-scoped grants for more capabilities, guest search, legal hold, IP allow-lists and session policies, an audit-log stream to an external store, webhooks for H6 and H5 events beyond the catalog, and a second tested identity provider (Microsoft Entra ID).

## Decisions taken (delegated)

Product decisions were delegated by the author and are recorded here as **decided**.

- **The workspace is the organization (decided).** One tenant boundary for SSO, SCIM, audit, policy, retention and export. Organizations above workspaces come with billing.
- **Guests are members of record with no rights by default (decided).** A guest is a `WorkspaceMember` with the new role `GUEST`, so their messages, dissent and reactions are attributed, foreign keys hold and erasure works as for anyone. The existing membership lookup (`getMembershipRole`) returns nothing for a guest, and `GUEST` holds no workspace action, so every existing check refuses guests unless it is one of the few guest-aware places (channels, pages and decisions they were given, their own settings). A CI scan fails the build if new code reads `WorkspaceMember` without choosing "full members" or "guest-aware".
- **Guests cannot be on teams, hold grants, create tokens or see the member directory (decided).** Guest access is always explicit and per item, so an admin can list exactly what a guest can see.
- **Capabilities, not custom roles (decided).** Thirteen capabilities, each with a lowest role (Owner, Admin, Member, or nobody) and grants to teams or people where allowed. Defaults reproduce today's behaviour exactly, so nothing changes until an owner changes it. Only the owner edits the policy.
- **Authority on every finalize (decided).** When a decision is finalized, Commons records how the person was allowed to (their role, or a grant through a team) on the decision and in its activity entry. Readers and auditors see "Finalized by Ada (Architecture team grant)".
- **API writes are always a person (decided).** Personal tokens act as their person with that person's current permissions; workspace tokens are read-only. Every write through the API is attributed to a human, shown "via API · <token name>".
- **Webhook payloads carry no content (decided).** Ids, titles as they appear in the activity feed, links and actors; never bodies, never private pages or conversations (which never produce activity). Receivers fetch details through the API with their own token, which enforces permissions.
- **OIDC first, one tested provider (decided).** `openid-client` (MIT) with discovery, PKCE, state and nonce. Okta (free Integrator plan) is the tested provider; CI uses a stand-in issuer. Other OIDC providers are expected to work and are listed as "standard OIDC" until tested.
- **Linking SSO to an existing account needs proof once (decided).** Matching on email alone would let whoever controls a domain take over accounts that also hold other workspaces. As in H1, the first SSO sign-in to an existing account asks the person to sign in the old way once; new people are created just in time.
- **Requiring SSO spares the owner (decided).** When SSO is required, members at verified domains must use it; the owner keeps their password and two-step as the way back in if the identity provider fails. Turning it on needs a successful test sign-in by the person turning it on and ends the affected members' other sessions.
- **SSO sign-ins skip Commons two-step (decided).** The identity provider is responsible for multi-factor sign-in; Commons says so on the SSO settings page.
- **A company can require two-step sign-in (decided, added 2027-01-01).** The owner can require two-step for everyone in the workspace, guests included.
  - Only the owner turns it on or off, and only after turning on two-step for their own account. A confirmation says how many people do not have it yet and what happens to them.
  - Turning it on signs nobody out. A person without two-step cannot open that workspace until they turn it on. They see a page that names the workspace and says why, with the usual set-up, and go straight in afterwards. Their other workspaces and their account settings keep working.
  - A session started through that workspace's own SSO does not need it: the identity provider handles the second step. Every other session does, Google and GitHub included. Commons cannot tell whether Google or GitHub asked for a second step, so it relies on two-step on the Commons account, which Google and GitHub sign-ins already ask for when it is on.
  - It is enforced on the server for every way a person can reach the workspace: the app, files, exports, live updates, their own API tokens, notifications and emails. Tokens that belong to the workspace (API, SCIM) and webhooks are not people and keep working.
  - A person may still turn off their own two-step, after a warning that names the workspaces they will lose until it is on again. The owner of a workspace with the rule must turn the rule off first, and the workspace cannot be transferred to someone without two-step, so an owner can never lock themselves out.
  - The change is in the audit log and reaches open tabs without a refresh. While the rule is on, the members list shows owners and admins who lacks two-step, and nothing else about their account.
- **Managed accounts (decided).** Accounts created by SSO or SCIM are "managed by <workspace>". Deactivating a managed account in SCIM removes it from the workspace, ends its sessions and, when it belongs to no other workspace, closes it (the existing 30-day grace and erasure apply).
- **Retention never deletes the record (decided).** Message retention deletes chat messages, their reactions, edits and attachments; it never deletes decisions, dissent, reviews, discussions, pages or tasks, and it keeps any message a decision was promoted from (as the decision's source). Shortening retention gives 7 days' notice in the app.
- **Imports parse in the browser (decided).** Files are read and parsed on the person's device and sent in small validated batches, which avoids Vercel's 4.5 MB request limit and needs no file storage. The server re-validates every item.
- **Workspace export needs file storage (decided).** The zip is built in the background into the existing R2 storage and kept 7 days; without storage the page says "Workspace export needs file storage, which isn't set up on this server."
- **Admin audit events are kept 1 year by default (decided)**, 2 years by choice; the activity record stays as it is (never pruned) and remains part of the audit view.

## Why this gives admins an edge over Slack, Notion, Linear and GitHub

| | Slack | Notion | Linear | GitHub | Commons H7 |
| --- | --- | --- | --- | --- | --- |
| Who decided, and under what authority | Not recorded | Not recorded | Not recorded | Branch protection only | Every finalize records role or grant; shown on the record and in the audit log |
| Decision rights by team | No | No | No | Code owners (files) | "Finalize decisions" granted to a team, limited to the team's own decisions |
| Guests attributable on the record | Guest badge in chat | Guest in page history | Guests on paid plans | Outside collaborators | Guest badge on every message, dissent, reaction and audit row; access listed per item |
| Guest access model | Channels | Pages | Teams | Repositories | Channels, pages and decisions, fails closed, with end dates |
| Audit log on free plan | Enterprise Grid only | Enterprise only | Enterprise only | Enterprise only | Yes, filterable by team and "how" (app, API, SCIM, import), CSV and JSON |
| API writes attributable to a person | Bot users | Integrations | Personal keys | Apps or users | Always a person; workspace tokens read-only |
| Webhooks without content | Message bodies | Page data | Issue data | Full payloads | Ids, titles and links only; details through the permissioned API |
| SSO and SCIM | Business+ and Grid | Business and Enterprise | Business and Enterprise | Enterprise | Included at $0 (OIDC, SCIM Users) |
| Retention that keeps decisions | Per message | Not for pages | No | No | Chat expires; decisions, reasons and dissent never do |

## Free plan limits checked (31 December 2026)

| Service | Free limit | H7 use at test-team scale (20 to 50 people, 1 to 3 workspaces) | Headroom |
| --- | --- | --- | --- |
| Neon | 0.5 GB storage | Audit events (about 300 bytes each, about 30,000 a year), webhook deliveries pruned after 30 days, tokens, teams, grants, import jobs: under 20 MB a year | Large |
| Upstash Redis | 500,000 commands a month | API rate limits (2 to 3 commands a request), capability cache, SSO flow state, webhook "has endpoints" flags: about 40,000 a month at a few thousand API calls a day | Comfortable |
| Ably | 6 million messages a month | Content-free notices for teams, permissions, guests, audit, tokens, webhooks, imports, SSO and exports: under 30,000 a month | Comfortable alongside H3 to H6 |
| Vercel Hobby | Function invocations and duration within Hobby limits; 4.5 MB request and response bodies | API calls, SCIM calls and webhook attempts are short functions; imports are sent in batches under 1 MB; exports go to R2 and are downloaded from there | Fine at test-team scale. Vercel Hobby is non-commercial: Vercel Pro is still the first paid trigger when Commons charges |
| Cloudflare R2 | 10 GB storage, 1 million writes and 10 million reads a month | Workspace exports (a few MB each), kept 7 days | Large |
| Resend | 3,000 emails a month, 100 a day | Guest invitations and expiry notices: a handful a week | Large |
| GitHub Actions | Free for this public repository | One more scheduled workflow every 10 minutes (the enterprise sweep) | Free |
| Okta Integrator Free plan | Free developer tenant, OIDC apps and SCIM provisioning for testing | Only the author's manual check of SSO and SCIM | Free; optional |
| npm packages | — | `openid-client` 6 (MIT, with `jose`), `undici` (MIT) for pinned webhook connections | $0 |

New setup for the author: **none required.** Recommended: `SECRETS_ENCRYPTION_KEY` (32+ random characters) in Vercel Production before the first SSO connection or webhook, so stored client secrets and webhook secrets do not depend on `JWT_SECRET`. Optional: a free Okta Integrator account to try SSO and SCIM by hand. The enterprise sweep workflow reuses the existing `DIGEST_RUN_SECRET`.

## Success measures

- A 30-person seeded workspace with five teams: `@platform` in a message notifies the six platform members once each; adding the team to a private channel adds them, a new team member joins the channel within 5 seconds and a removed one leaves it (real-database and browser tests).
- With "Finalize decisions" granted to the Architecture team for its own decisions, an Architecture member can finalize an Architecture-owned decision and cannot finalize a Platform-owned one; the record shows "Finalized by Ada (Architecture team grant)"; with no policy changes, every existing permission test still passes unchanged.
- A guest given one channel and one decision can read and post in that channel and read and dissent on that decision, and gets FORBIDDEN or NOT_FOUND from every other procedure in the guest matrix test (Home, search, lists, directory, pages, tasks, AI, settings of the workspace); the scan test fails on a new unclassified `WorkspaceMember` read.
- The audit log answers "who granted what to whom last week" in one filter, shows role at the time and "via API · ci-bot" for API writes, and exports the same rows as CSV and JSON.
- A personal token with `decisions:write` proposes a decision through `POST /api/v1/workspaces/{id}/decisions` that appears live in the app attributed to its person "via API"; a revoked or expired token gets 401 at once; the 121st request in a minute gets 429 with `Retry-After`.
- A webhook endpoint receives `decision.finalized` within 5 seconds of the finalize, with a signature that verifies with the documented recipe; an endpoint that answers 500 is retried on schedule and listed in the delivery log; an endpoint pointing at `http://169.254.169.254` or a private address is refused at save and at delivery.
- A seeded Notion export (40 pages in folders, two databases, internal links) imports into the same tree with working links and two databases, and "Undo import" moves everything it created to the trash.
- Against the stand-in issuer in CI (and Okta by hand before release): SSO test, enable and require; a new person is created just in time; an existing account is linked only after the one-time proof; with SSO required, a password sign-in by a member at the domain is refused while the owner's works.
- A SCIM client following RFC 7644 creates, finds by `userName`, patches `active: false` and deletes a user; the person is removed from the workspace and their sessions end within 5 seconds; every call shows in the audit log as "SCIM".
- Message retention of 30 days deletes a 31-day-old channel message on the next run, keeps a 31-day-old message that a decision was promoted from, and never touches decisions; the run's counts show in the audit log.
- A workspace export of the seeded workspace produces a zip with decisions (full records), discussions, public channel messages, workspace pages as Markdown, databases and tasks as CSV, members and teams, and the audit log, and no private conversation or private page.
- New screens pass WCAG 2.2 AA in light and dark at phone, tablet and desktop widths; running cost stays $0.

## Constraints

- **Budget:** $0. Two new open-source dependencies (`openid-client`, `undici`, both MIT). No identity broker (Auth0, WorkOS, Clerk), no queue service, no paid storage.
- **Security:** tokens and SCIM secrets are shown once and stored as SHA-256 hashes of high-entropy values; client secrets and webhook signing secrets are sealed with AES-256-GCM (they must be read back to be used); no secret appears in logs, error reports, activity or audit metadata; every external call (identity provider discovery, webhooks) refuses internal addresses.
- **Privacy:** guests see only what they were given; webhooks and audit metadata carry no bodies; workspace export leaves out private conversations and private pages; IP addresses are kept only on admin audit events and pruned with them.
- **Live updates stay content-free:** notices carry ids, never text.
- **Data:** one additive migration (`20270104_enterprise`), which sorts after H6's `20270103_intelligence`. The only change to existing rows is new nullable columns and one new enum value (`WorkspaceRole.GUEST`). Production migrations go through `migrate-production.yml` with the author's approval.
- **Accessibility:** WCAG 2.2 AA; admin tables are real tables with captions and sortable headers; filters are labelled; destructive actions confirm.
- **Process:** one issue and pull request per TDD row into `dev`, merged when all checks pass; live updates tested in each pull request.

## Risks and open questions

- **Schedule (risk).** Ten features in about two build days across about twelve agents. Row 1 lands the schema, the capability model, guest fail-closed plumbing, the audit writer, the token core, the sealing helper, stub routers with final inputs, live rules and the slot lists, so rows 2 to 11 own separate files. What does not fit goes to the January list; SSO and SCIM are the most likely to spill, and their rows are independent of the rest.
- **Guest leaks (risk, the largest).** Commons has about 30 direct membership lookups and 11 files with raw SQL membership checks. Row 1 changes the shared lookup to return nothing for guests, gives `GUEST` no workspace action, converts every raw check to a helper with an explicit "full members" or "guest-aware" choice, and adds a CI scan and a guest matrix test. Any place missed fails closed (the guest is refused), never open.
- **Ordering with H6 (risk).** H6 is being built in parallel. H7's migration sorts after `20270103_intelligence` and touches different tables, so either can merge first on `dev`; the release applies both in order. H6's AI procedures refuse guests through the same shared lookup; H6 retrieval's membership predicates are in the scan's list.
- **SSO lockout (risk).** Requiring SSO needs a successful test sign-in first, spares the owner, and can be turned off by the owner at any time; removing the connection turns enforcement off.
- **Account takeover through a claimed domain (decided).** Domains are verified by DNS and unique across Commons; existing accounts link only after a one-time proof; SCIM adds a membership to an existing account at a verified domain and tells the person, but never changes how they sign in.
- **Identity-provider differences (risk).** Claims vary (`email_verified` missing on some Entra ID setups). Commons requires `email` at a verified domain and treats a missing `email_verified` as verified only when the issuer is the connection's own issuer and the domain is verified; this is stated on the settings page. A second tested provider is on the January list.
- **Webhook abuse (risk).** SSRF is the main risk: HTTPS only, DNS resolved and pinned through `undici` with every resolved address checked against private, loopback, link-local, CGNAT and metadata ranges, no redirects, 10-second timeout, response bodies truncated. Endpoints are limited to 10 per workspace.
- **API load on free tiers (risk).** Rate limits per token (120 a minute, 30 writes) and per workspace (600 a minute) keep Upstash and Neon well inside free limits; API responses are paginated at 50 items (at most 100).
- **Imports at the edge of the browser (risk).** Zips up to 50 MB, 2,000 pages and 20,000 rows; anything larger is refused with the limits named. Notion's export format changes from time to time; the parser tolerates unknown files and reports them.
- **Retention deletes data (risk).** Owner only, 7 days' notice in the app before the first run that deletes anything, decision sources kept, counts audited, and no retention for decisions, discussions, pages or tasks in H7.
- **Admin audit volume (risk).** Admin events are rare; activity events are already stored; the audit view reads both with keyset pagination over existing and new indexes.
