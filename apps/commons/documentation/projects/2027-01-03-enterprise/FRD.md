# FRD: Enterprise (Horizon 7)

Status: approved for build 2026-12-31 (decisions taken under the author's delegation). Next: TDD, then the build by 3 January 2027.

## Summary

The [PRD](./PRD.md) makes Commons adoptable by a team larger than 20. This FRD fixes the features testably:

- **Foundation**: the Organization settings group, capabilities inside the existing permission helpers, guest access that fails closed, admin audit events, how an action was made, sealed secrets and the enterprise sweep.
- **Teams**: groups for mentions, access and assignment.
- **Roles and permissions**: thirteen capabilities, bounded lowest roles, grants, and the authority behind every finalize.
- **Guests**: per-item access to channels, pages and decisions.
- **Audit log**: one admin timeline, filterable, exportable, live.
- **API**: personal and workspace tokens and a REST API.
- **Webhooks**: signed, retried, logged, safe.
- **Imports**: Markdown, CSV and Notion.
- **Single sign-on**: verified domains and one OpenID Connect connection.
- **SCIM**: SCIM 2.0 Users.
- **Data retention and workspace export.**

The decisions in the PRD's "Decisions taken" and "Risks" are final for this build.

Words used here:
- **Owner, Admin, Member, Guest:** the workspace roles; `GUEST` is new. **Manager:** an Owner or Admin (today's matrix). **Full member:** Owner, Admin or Member.
- **Capability:** one of the thirteen named permissions in the Capability table. **Lowest role:** the least role that holds a capability by role. **Grant:** a capability given to a team or a person beyond their role.
- **Authority:** how a person was allowed to finalize: `role:<ROLE>`, `grant:team:<teamId>` or `grant:person`.
- **Team:** a named group of full members in a workspace with a handle. **Lead:** a team member who manages that team's members.
- **Guest grant:** access for one guest to one channel, page or decision.
- **Activity event:** the existing, member-visible record (`ActivityEvent`). **Admin event:** a new admin-only record (`AuditEvent`). **Audit log:** the admin view of both.
- **Via:** how an action was made: `APP` (default), `API` (with the token), `SCIM`, `IMPORT` (with the import), `AUTOMATION` (H5 rules) or `SYSTEM` (sweeps and expiry).
- **Personal token, workspace token, SCIM token:** bearer secrets for the REST API (acting as one person), the REST API (read-only for one workspace) and the SCIM endpoint (one workspace).
- **Endpoint:** a webhook receiver URL. **Event:** a webhook message produced from an activity event. **Delivery:** one attempt series of one event to one endpoint.
- **Verified domain:** an email domain a workspace proved through DNS. **Connection:** the workspace's OpenID Connect settings. **Managed account:** an account created by SSO or SCIM for a workspace.
- **Not set up:** a feature's server dependency is missing (file storage for workspace export, email for guest invitation emails); the feature says so and the rest works.

## Flows

**F1. Organization settings**
1. Workspace settings gain an **Organization** group with pages: **Teams**, **Permissions**, **Guests**, **Audit log**, **API**, **Webhooks**, **Imports**, **Domains and SSO**, **SCIM**, **Data** (retention and export). Each page is shown only to people who hold its capability (Permissions table); others do not see the entry.
2. On phones the group is a list that opens each page full screen; on tablets and desktop it is a second column in settings.

**F2. Teams**
1. Organization → **Teams** (or the sidebar's **Teams**): a directory of teams (name, handle, members, lead avatars). **New team** opens a dialog: name, handle (suggested from the name), description, members (people picker of full members), leads.
2. A team page `/workspace/<id>/teams/<handle>`: header (name, `@handle`, description, **Edit**, **Archive**), tabs **Members** (with leads first, **Add people**, **Remove**, **Make lead**), **Decisions** (owned by the team, filter Proposed or Decided), **Tasks** (open tasks owned by the team), **Channels** (channels the team was added to, **Add to channel**).
3. Typing `@` in any composer suggests teams after people ("@platform · Team · 6 people"). Sending notifies each team member once.
4. A channel's member dialog has **Add a team**; members added that way show "via @platform".
5. Decision and task forms have **Team** (a select of teams); lists filter by team.

**F3. Permissions**
1. Organization → **Permissions** shows the capability matrix: one row per capability, a plain description, the lowest role as a select (only allowed values), and its grants as chips ("@architecture · own decisions", "Ada Lovelace") with **Add grant**. Members and admins see it read-only; only the owner changes it.
2. **What can this person do?**: pick a person to see each capability with yes or no and why ("Admin role", "Grant through @architecture, own decisions only", "Not allowed").
3. Every member sees **Your permissions** in Settings → Your workspaces → <workspace> (the same list for themselves).
4. Saving shows "Permissions updated. Changes apply now." and updates other tabs.

**F4. Guests**
1. Organization → **Guests** → **Invite a guest**: email or username, what to share (search channels, pages and decisions; each with its access: channel "Read and post", page "Read" or "Read and comment", decision "Read and dissent"), an optional end date (default none; presets 30, 90 days), a note. **Send invite** emails the link when email is set up; otherwise it shows the single-use link to copy ("Email isn't set up on this server. Copy the link and send it yourself.").
2. The guest opens the link, signs in or signs up (any method), and lands on **Shared with you** for that workspace: the items shared with them, grouped by kind, each opening normally.
3. The workspace switcher shows the workspace with a "Guest" chip. The guest's navigation has only **Shared with you**, the channels they were given, and their notifications.
4. Admins see the Guests page: a table (name, email domain, invited by, shared items count, ends, last active) with **Edit access**, **Extend**, **Make member**, **Remove**.
5. Three days before an end date the inviter gets "Guest access for <name> ends in 3 days" with **Extend**. On the date the guest is removed.

**F5. Audit log**
1. Organization → **Audit log**: a table, newest first: time, actor (avatar, name, role chip at the time, team chips), how ("App", "API · ci-bot", "SCIM", "Import · Notion, 3 Jan", "Automation", "System"), what happened (a sentence, "Ada granted Finalize decisions to @architecture (own decisions)"), the item (a link), and for admin events a details disclosure (IP, device, changed values).
2. Filters above: people, team, area (Members and access, Decisions, Conversations, Knowledge, Work, Integrations, Sign-in and security, Data), action (multi-select within the area), item (search by title), how, date range (presets: today, 7 days, 30 days, custom). Filters live in the URL.
3. **Export** (CSV or JSON) exports the filtered rows; up to 10,000 rows download at once; more run in the background and arrive as a notification with a link.
4. New entries arriving while the page is open show "3 new events" at the top; choosing it inserts them.

**F6. API tokens and docs**
1. Settings → **API tokens** (personal): **New token**: name, workspace (one, or all your workspaces), scopes (checkboxes with descriptions), expiry (30, 90, 365 days). The token is shown once with **Copy** and "You won't see this again."; the list shows name, prefix (`cmns_pat_ab12…`), scopes, workspaces, created, last used, expires, **Revoke**.
2. Organization → **API**: workspace tokens with the same flow (scopes `read`, `audit:read`), and members' personal tokens that can reach this workspace (name, owner, scopes, last used, **Revoke** for admins).
3. The public **Developers** page explains authentication, scopes, pagination, errors, rate limits and webhooks, and links the OpenAPI document.

**F7. Webhooks**
1. Organization → **Webhooks** → **Add endpoint**: URL, description, events ("All events" or a grouped checklist). **Save** checks the URL and shows the signing secret once.
2. An endpoint page: status (Active, Failing since …, Turned off), **Send test event**, **Rotate secret** (old secret valid 24 hours), **Turn off/on**, **Delete**, and the **Deliveries** table (event, time, attempts, last status code, duration) with a details drawer (request headers and body, response status and first 512 characters) and **Redeliver**.

**F8. Imports**
1. Organization → **Imports** → **New import**: choose **Markdown** (files or a zip), **CSV** (a file; then "Into a new database" or "Into tasks"), or **Notion** (the zip from Notion's "Export → Markdown & CSV"). Choose the destination (top level or under a page).
2. Commons reads the files on the device and shows a **preview**: what will be created (pages, databases, rows, tasks), warnings ("12 images won't be imported", "3 links point outside the export"), and for CSV the column mapping (property name and type, or task field).
3. **Import** shows progress ("Creating 214 of 640 pages…"); leaving the page pauses it; returning offers **Resume**.
4. When done: "Imported 640 pages and 2 databases from Notion." with **Open** and **Undo import** (7 days). The Imports page lists past imports with counts, who, when and **Undo**.

**F9. Domains and SSO**
1. Organization → **Domains and SSO** → **Add domain**: `acme.com`. Commons shows a DNS TXT record (`_commons-verify.acme.com` with value `commons-verify=<token>`) and **Verify** (checks now; also checked every 10 minutes for 7 days).
2. **Single sign-on**: the redirect URI to paste in the identity provider, then issuer URL, client id, client secret, "Create accounts for new people at verified domains" (on), **Save** (checks discovery). **Test sign-in** opens the provider in the same tab and returns with "Test passed: signed in as ada@acme.com" or the reason.
3. After a passed test: **Turn on SSO** (people can choose it), then **Require SSO for acme.com** with a confirmation that names how many members it affects, that their other sessions end, and that the owner keeps password sign-in.
4. The sign-in page has **Continue with SSO**: email → the provider → back signed in. When a password, Google or GitHub sign-in is refused because SSO is required: "<Workspace> requires single sign-on for acme.com addresses. Continue with SSO."
5. A first SSO sign-in to an existing account: "You already have a Commons account with ada@acme.com. Sign in the usual way once to connect single sign-on." then the normal sign-in, then connected.

**F9b. Required two-step**
1. Organization → **Two-step** → **Require two-step sign-in**. A dialog says "3 people don't have two-step sign-in yet. They stay signed in, but can't open Acme until they turn it on."
2. One of them opens Acme: "Acme requires two-step sign-in", why, and **Set up two-step**. They scan the code, enter it, save their recovery codes and choose **Open Acme**.
3. Later they choose **Turn off two-step** in their own settings: "You won't be able to open Acme until you turn it on again."

**F10. SCIM**
1. Organization → **SCIM** (after a verified domain and a connection exist): the base URL (`https://<app>/api/scim/v2`), **New token** (shown once), the token list (created, last used, **Revoke**), and recent SCIM operations (link to the audit log filtered by "SCIM").

**F11. Data**
1. Organization → **Data** → **Message retention**: "Keep messages" select (Forever, 30, 90, 365, 730 days) with a sentence of what it means. Shortening it shows "Messages older than 90 days will be deleted from 10 January. Decisions, discussions, pages and tasks are never deleted by retention." and a banner on the Data page until then.
2. **Admin audit events**: keep 1 year or 2 years.
3. **Export workspace**: **Start export** → "Preparing your export. We'll notify you when it's ready." The list shows exports (requested by, when, size, **Download** until it expires in 7 days).

## Capabilities

| Capability | What it allows | Default lowest role | Allowed lowest roles | Grants |
| --- | --- | --- | --- | --- |
| `CREATE_DISCUSSION` | Start discussions | Member | Member, Admin | Teams, people |
| `PROPOSE_DECISION` | Propose decisions (create, promote from a reply, message or page) | Member | Member, Admin | Teams, people |
| `FINALIZE_DECISION` | Finalize and replace decisions | Admin | Member, Admin, Owner | Teams (all decisions, or only the team's own), people |
| `CREATE_CHANNEL` | Create channels (the existing "who may create channels" setting) | Member | Member, Admin | None |
| `CREATE_PAGE` | Create pages and databases | Member | Member, Admin | Teams, people |
| `INVITE_MEMBERS` | Add members and manage invite links | Admin | Member, Admin | Teams, people |
| `INVITE_GUESTS` | Invite guests and change their access | Admin | Member, Admin | Teams, people |
| `MANAGE_TEAMS` | Create, edit and archive any team | Admin | Member, Admin | People |
| `USE_API` | Create personal tokens for this workspace | Member | Member, Admin, nobody | Teams, people |
| `VIEW_AUDIT_LOG` | See and export the audit log | Admin | Admin, Owner | People |
| `MANAGE_INTEGRATIONS` | Workspace tokens, webhooks, the GitHub connection | Admin | Admin, Owner | People |
| `IMPORT_DATA` | Run and undo imports | Admin | Member, Admin, Owner | People |
| `EXPORT_WORKSPACE` | Export the whole workspace | Owner | Admin, Owner | None |

Always the owner's alone (not capabilities): edit the policy and grants, domains, SSO, SCIM, retention, delete the workspace, transfer ownership. Always managers' (unchanged): workspace name and settings, member roles (owner), removing members, editing or deleting any decision (`MANAGE_DECISION`), H6's AI switch. Guests hold no capability.

## Functional requirements

### Foundation

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Organization settings. | 1 to 8 | Given a person in workspace settings, then the Organization group lists only the pages whose capability or owner rule they meet (Permissions table); opening a page without it returns FORBIDDEN from its queries and shows "You don't have access to this page." |
| FR-2 | Guest role fails closed. | 3 | Given a guest, then every existing query and mutation that is not listed as guest-aware (FR-20) refuses them exactly as it refuses a non-member (FORBIDDEN or NOT_FOUND), including Home, search, lists, the member directory, activity, pages tree, tasks, projects, cycles, H6 AI and workspace settings; a CI scan fails when server code reads `WorkspaceMember` (Prisma or SQL) outside the membership helpers without declaring "full members" or "guest-aware". |
| FR-3 | Via. | 4, 5 | Given an action made through the API, SCIM, an import, an H5 automation or a sweep, then the activity event and any admin event it writes record `via` (`API`, `SCIM`, `IMPORT`, `AUTOMATION`, `SYSTEM`) and the token, import or rule id; actions in the app record `APP`; the activity feed shows "via API · <token name>" and similar. |
| FR-4 | Admin events. | 4 | Given any action listed in the Admin events table, then one `AuditEvent` is written in the same transaction with workspace, actor (person, token, SCIM or system), actor's role at the time, action, item type, id and label, changed values without secrets, IP and device label, and time; admin events are never visible outside the audit log. |
| FR-5 | Sealed secrets. | 5, 6, 7 | Given an SSO client secret or a webhook signing secret, then it is stored sealed with AES-256-GCM under a key from `SECRETS_ENCRYPTION_KEY` (or, when unset, derived from `JWT_SECRET` with a purpose label) and never returned by any query after creation; token and SCIM secrets are stored only as SHA-256 hashes. |
| FR-6 | Enterprise sweep. | 3, 4, 6, 7, 8 | Given the scheduled sweep (every 10 minutes, the existing scheduler secret), then it retries due webhook deliveries, re-checks pending domains, removes expired guests and sends expiry reminders, runs retention once a day per workspace, builds requested exports, and prunes deliveries (30 days), expired admin events, finished import data and expired exports; each step is safe to repeat and bounded in time. |

### Teams

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-7 | Create and edit teams. | 1 | Given `MANAGE_TEAMS`, then a team can be created with a name (1 to 60), a handle (2 to 30 of `a-z 0-9 - _`, unique among the workspace's teams and not equal to the username of a current full member), a description (up to 280) and members; name, handle and description can be edited; at most 100 active teams per workspace and 500 members per team; TEAM_CREATED and TEAM_UPDATED activity events. |
| FR-8 | Members and leads. | 1 | Given `MANAGE_TEAMS` or being a lead of the team, then full members can be added and removed and leads set (at least one lead is not required); guests cannot be added (refused with "Guests can't join teams."); leaving or being removed from the workspace removes all team memberships; the added person gets TEAM_ADDED (unless they added themselves); one TEAM_MEMBERS_CHANGED activity event per change with counts. |
| FR-9 | Archive. | 1 | Given `MANAGE_TEAMS`, then a team can be archived and restored (no hard delete); an archived team keeps its decisions, tasks and history, stops resolving as a mention (shown as plain text), cannot be added to channels or granted capabilities, and its grants stop applying while archived. |
| FR-10 | Team mentions. | 1 | Given text with `@handle` of an active team in a discussion, reply, message, page or task description, then each current team member who can read the place, other than the writer, gets one MENTION notification ("mentioned @platform") per item version, de-duplicated with a direct mention of the same person; a mention of a team with more than 100 members notifies nobody and shows "Teams over 100 people can't be mentioned."; a person's own username wins over a team handle. |
| FR-11 | Team in channels. | 1 | Given a channel steward (H3) or a manager, when they add a team to a channel (public or private), then current team members who are not participants join with "via @team"; people who later join the team join the channel within 5 seconds; people removed from the team leave channels they joined only through it; removing the team from the channel removes participants who joined only through it; guests never join through a team. |
| FR-12 | Owning team. | 1 | Given a decision's stewards (H2) or a task's editors (H5), then the decision or task can have one owning team (active team of the workspace) or none; lists, saved views and the API filter by team; the team page shows them; changing it is recorded in the decision's details activity and the task history. |
| FR-13 | Team directory and page. | 1 | Given a full member, then the directory lists active teams (archived behind a filter) and a team page shows F2.2; guests cannot see teams (FR-2). |

### Roles and permissions

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-14 | Capability model. | 2 | Given the Capability table, then a person holds a capability in a workspace when they are a full member and (their role is at least the capability's lowest role, or a grant applies to them directly or through an active team they belong to); owners hold every capability; guests hold none; with no policy rows, each capability's result equals today's permission matrix and every existing permission test passes unchanged. |
| FR-15 | Edit the policy. | 2 | Given the owner, then each capability's lowest role can be set to an allowed value only (Capability table; others refused with BAD_REQUEST); members and admins see the policy read-only; a POLICY_CHANGED admin event records the capability and the old and new values. |
| FR-16 | Grants. | 2 | Given the owner, then a grant of a grantable capability can be added for an active team or a full member, and removed; a `FINALIZE_DECISION` grant to a team has a scope, "All decisions" or "Only the team's own decisions" (decisions whose owning team is that team); at most 50 grants per workspace; CAPABILITY_GRANTED and CAPABILITY_REVOKED admin events. |
| FR-17 | Enforcement. | 2 | Given any action in the Capability table, then the server checks the capability with the existing helper (`requireWorkspaceAction`) before acting, including the H2 to H5 paths (create discussion, propose and promote, finalize and replace, create channel, create page and database, add member and invite links, guests, teams, tokens, audit, integrations including GitHub, imports, export); policy and grant changes apply to the next request (cache invalidated in the same transaction's after-commit step); denials are recorded as today. |
| FR-18 | Authority on finalize. | 2 | Given a decision finalized or replaced, then the decision stores `finalizedAuthority` (`role:ADMIN`, `role:OWNER`, `role:MEMBER`, `grant:team:<id>` or `grant:person`) and the DECISION_FINALIZED or DECISION_SUPERSEDED activity summary includes it; the record shows "Finalized by Ada (Admin)" or "(Architecture team grant)"; the API and export include it. When several apply, a role wins over a grant and a person grant over a team grant. |
| FR-19 | Effective permissions. | 2 | Given a member, then "Your permissions" lists each capability with yes or no and the reason; given the owner or an admin, then "What can this person do?" shows the same for any full member; the client query returns the viewer's capability set used to show or hide controls (never the only guard). |

### Guests

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-20 | Guest-aware places. | 3 | Given a guest, then exactly these are guest-aware: the workspace in their workspace list with a "Guest" chip; **Shared with you**; channels with a channel grant (read, post, react, thread, mention people who are participants; not create, archive or add people); pages with a page grant (read, or read and comment; not edit, move, share or see subpages unless separately granted); decisions with a decision grant (read the record, react, record, edit and withdraw their own dissent; not edit, finalize, review, link or see the source discussion unless separately granted); their notifications about those items; their own account settings; and the guest invitation flow. |
| FR-21 | Invite a guest. | 3 | Given `INVITE_GUESTS`, then a guest is invited by email or username with 1 to 50 grants and an optional end date (1 to 365 days ahead); an existing account that is already a full member is refused ("Ada is already a member."); otherwise a single-use invite link (7 days) carrying role GUEST and the grants is created and emailed when email is set up (else shown to copy); accepting creates the GUEST membership and the grants; GUEST_INVITED admin event, MEMBER_ADDED activity event with role GUEST. |
| FR-22 | Grants for guests. | 3 | Given `INVITE_GUESTS`, then grants can be added and removed for a guest at any time; a channel grant adds a conversation membership (removing it removes the membership); a page grant gives READ or COMMENT; a decision grant gives the F4 rights; a private page or private channel can be granted only by someone who can read it; GUEST_GRANT_ADDED and GUEST_GRANT_REMOVED admin events; the guest's open tabs update within 5 seconds. |
| FR-23 | Guest labels. | 3 | Given a guest's name anywhere it appears (messages, replies, dissent, reactions lists, page comments, mentions, activity, audit, people pickers), then a "Guest" label follows it (text, not colour alone); admins also see the guest's email domain on the Guests page and in the audit log. |
| FR-24 | What guests cannot do. | 3 | Given a guest, then they cannot create discussions, decisions, channels, pages or tasks, be added to teams, hold grants, create tokens, invite anyone, see member emails, see the member directory or mention a team; each attempt returns FORBIDDEN; people pickers shown to a guest list only participants of the place. |
| FR-25 | End dates and removal. | 3 | Given a guest with an end date, then 3 days before it the inviter (or, if gone, the managers) gets GUEST_EXPIRING once; at the date the sweep removes the guest (memberships, grants and conversation memberships) with a MEMBER_REMOVED activity event (`via SYSTEM`, "access ended") and a GUEST_REMOVED admin event; their content stays attributed with the "Guest" label. |
| FR-26 | Manage guests. | 3 | Given `INVITE_GUESTS`, then the Guests page lists guests (F4.4) and pending guest invites, and allows changing grants, extending or clearing the end date, making a guest a member (requires `INVITE_MEMBERS`; grants are removed and the role becomes MEMBER, GUEST_PROMOTED admin event), and removing; at most 500 guests per workspace. |

### Audit log

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-27 | One timeline. | 4 | Given `VIEW_AUDIT_LOG`, then the audit log lists the workspace's activity events and admin events newest first with keyset pagination (50 per page), each as F5.1: time, actor with role at the time (admin events) or current role (activity events, marked "now"), team chips (current), via, a sentence, the item link (or the item's label when deleted) and, for admin events, details. |
| FR-28 | Filters. | 4 | Given filters (people, team, area, actions, item, via, date range), then only matching rows show, filters combine with AND (values within one filter with OR), "team" matches actors who are currently in the team, the URL holds the filters, and a filtered view loads in under 500 ms p95 on 200,000 rows. |
| FR-29 | Export. | 4 | Given `VIEW_AUDIT_LOG` and a filtered view, then **Export** produces CSV (RFC 4180, UTF-8 with BOM, one row per entry, columns time UTC, actor, actor id, role, teams, via, token or import, action, item type, item id, item label, details JSON, IP, device) or JSON Lines with the same fields; up to 10,000 rows return directly, larger exports (up to 200,000) are built by the sweep into file storage and notified as EXPORT_READY; every export writes an AUDIT_EXPORTED admin event with the filters. |
| FR-30 | Append-only and retention. | 4, 8 | Given admin events, then no procedure or API edits or deletes one; the sweep deletes admin events older than the workspace's audit retention (365 days by default, or 730); activity events are not pruned. |
| FR-31 | Live. | 4 | Given the audit log open, when a new event is written in the workspace, then within 5 seconds the page shows "<n> new events" without moving the list; choosing it shows them at the top and announces the count politely. |

### API

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-32 | Personal tokens. | 5 | Given a full member with `USE_API` in at least one chosen workspace, then they can create a personal token with a name (1 to 60), one workspace or "all my workspaces" (only those where they hold `USE_API` at use time), scopes from `read`, `discussions:write`, `decisions:write`, and an expiry of 30, 90 or 365 days; the secret `cmns_pat_<id>_<secret>` is shown once; at most 20 active personal tokens per person; they can list (prefix, scopes, workspaces, created, last used, expires) and revoke their tokens; API_TOKEN_CREATED and API_TOKEN_REVOKED admin events in each reachable workspace. |
| FR-33 | Workspace tokens. | 5 | Given `MANAGE_INTEGRATIONS`, then workspace tokens can be created with a name, scopes from `read` and `audit:read` (`audit:read` only if the creator holds `VIEW_AUDIT_LOG`) and an expiry (30, 90, 365 days); shown once as `cmns_ws_<id>_<secret>`; at most 20 active per workspace; listed and revoked by managers of integrations; admins can also revoke members' personal tokens for their workspace (the token stops working there only). |
| FR-34 | Token storage and checks. | 5 | Given a token, then only its id, a SHA-256 hash of the 32-byte secret, the last four characters, scopes, owner, workspaces, expiry, last use (updated at most every minute) and revocation are stored; verification looks up by id and compares hashes in constant time; a missing, malformed, unknown, expired or revoked token gets 401 `unauthorized`; a personal token whose person was closed, erased, or is no longer a full member of the requested workspace (or lost `USE_API`) gets 403 `forbidden` for that workspace; no token appears in logs or error reports. |
| FR-35 | Endpoints. | 5 | Given a valid token, then these JSON endpoints exist under `/api/v1`: `GET /me`; `GET /workspaces`; `GET /workspaces/{id}/members`; `GET /workspaces/{id}/teams`; `GET /workspaces/{id}/decisions` (filters `status`, `team`, `updatedSince`, `q`); `GET /decisions/{id}` (full record: fields, type, status, owner, team, deciders, decided date, authority, dissent, links, supersession, reviews, source link); `POST /workspaces/{id}/decisions` (propose); `GET /workspaces/{id}/discussions`; `GET /discussions/{id}` (with replies); `POST /workspaces/{id}/discussions`; `POST /discussions/{id}/replies`; `GET /workspaces/{id}/pages`; `GET /pages/{id}` (Markdown); `GET /workspaces/{id}/tasks` (filters `status`, `team`, `decision`); `GET /tasks/{id}`; `GET /workspaces/{id}/activity`; `GET /workspaces/{id}/audit` (same filters as FR-28). |
| FR-36 | Scopes and actors. | 5 | Given a personal token, then reads and writes run as its person through the same services and permission helpers as the app (a write needs the scope and the capability); given a workspace token, then reads return only content every full member can read (decisions, discussions and replies, public channel content, pages that are not private and not in a private database, tasks, members without emails, teams, activity) and writes are refused (403 `insufficient_scope`); `audit:read` is needed for `/audit`; guests' tokens do not exist (FR-24). |
| FR-37 | Conventions. | 5 | Given any endpoint, then list responses are `{ data: [...], nextCursor }` with `limit` (default 50, at most 100) and an opaque `cursor`; errors are `{ error: { code, message, requestId } }` with codes `unauthorized` (401), `forbidden` and `insufficient_scope` (403), `not_found` (404), `invalid_request` (400, with `fields`), `rate_limited` (429), `conflict` (409), `internal` (500); times are ISO 8601 UTC; ids are Commons ids; every response has `X-Request-Id`; write endpoints accept an `Idempotency-Key` header (24 hours). |
| FR-38 | Rate limits. | 5 | Given API traffic, then each token gets 120 requests a minute (of which 30 writes) and each workspace 600 a minute across tokens; responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`; over the limit returns 429 `rate_limited` with `Retry-After`. |
| FR-39 | Attribution. | 5 | Given a write through the API, then it is attributed to the token's person, its activity event has `via API` and the token name, and the decision or discussion shows "via API" next to the author on its record. |
| FR-40 | OpenAPI and Developers page. | 5 | Given `/api/v1/openapi.json`, then it is an OpenAPI 3.1 document generated from the endpoint schemas, listing every endpoint, scope, parameter, response and error; the public Developers page documents authentication, scopes, pagination, errors, rate limits, idempotency, webhooks and signature verification (with a Node example), and links the document. |

### Webhooks

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-41 | Endpoints. | 5 | Given `MANAGE_INTEGRATIONS`, then an endpoint can be created with an HTTPS URL (up to 2,000 characters), a description (up to 200) and events (all, or a subset of the catalog), edited, turned off and on, and deleted; at most 10 per workspace; WEBHOOK_CREATED, WEBHOOK_UPDATED and WEBHOOK_DELETED admin events. |
| FR-42 | Event catalog. | 5 | Given an activity event of a kind in the catalog, then an event of the matching type is produced for each active endpoint subscribed to it: `decision.proposed`, `decision.edited`, `decision.finalized`, `decision.superseded`, `decision.deleted`, `decision.dissent_recorded`, `decision.linked`, `decision.review_requested`, `decision.reviewed`, `decision.revisited`, `decision.outcome_reviewed`, `decision.delivered`, `discussion.created`, `discussion.deleted`, `comment.created`, `question.answered`, `channel.created`, `channel.archived`, `poll.closed`, `page.created`, `page.verified`, `task.created`, `task.completed`, `project.created`, `cycle.completed`, `member.added`, `member.removed`, `member.role_changed`, `team.created`, `team.members_changed`, `import.completed`; plus `ping` for tests. |
| FR-43 | Payload. | 5 | Given an event, then its JSON body is `{ id, type, createdAt, workspace: { id, name }, actor: { id, name, role, via, guest }, subject: { type, id, url }, data }` where `data` is the activity summary (titles, numbers, statuses, roles; never bodies, emails or private items); private pages, private channels and direct messages never produce events (they produce no activity). |
| FR-44 | Signature. | 5 | Given a delivery, then it is a `POST` with `Content-Type: application/json`, `User-Agent: Commons-Webhooks/1`, `Commons-Event`, `Commons-Delivery` (the event id, stable across retries) and `Commons-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" with the endpoint secret>`; after a rotation, both the new and the old signature (`v1=…,v1=…`) are sent for 24 hours; the secret (`whsec_` and 32 random bytes) is shown once at creation and rotation. |
| FR-45 | Delivery and retries. | 5 | Given a new event, then the first attempt is made right after the change commits (in the request's after-response step) and further attempts by the sweep after about 1 minute, 10 minutes, 1 hour, 4 hours and 12 hours (6 attempts within about 18 hours); an attempt succeeds on a 2xx response within 10 seconds; redirects are not followed (counted as failures); delivery is at least once and order is not guaranteed (receivers de-duplicate on `Commons-Delivery`). |
| FR-46 | Internal addresses refused. | 5 | Given an endpoint URL, then it must be `https` (http only to the test receiver outside production), without credentials, on port 443 or 1024 to 65535; at save and at every attempt the host is resolved and refused when any address is private, loopback, link-local, unique-local, CGNAT, multicast, unspecified or a cloud metadata address, and the connection is made only to a checked address (no re-resolution); refusals show "This address can't receive webhooks." |
| FR-47 | Delivery log. | 5 | Given an endpoint, then its deliveries of the last 30 days are listed (event type, created, attempts, last status, last duration, next attempt) with details (request headers without the secret, body, response status, response headers and the first 512 characters of the response body as text); **Redeliver** queues a new attempt series for that event; **Send test event** sends `ping`. |
| FR-48 | Failing endpoints. | 5 | Given an endpoint whose deliveries have all failed for 3 days, or 50 deliveries in a row have failed, then it is turned off, its creator and the managers of integrations get WEBHOOK_DISABLED, and a WEBHOOK_DISABLED admin event is written; turning it back on resumes new events (old failed deliveries are not retried unless redelivered). |

### Imports

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-49 | Import sources and limits. | 6 | Given `IMPORT_DATA`, then imports accept Markdown (`.md` files or a `.zip` of folders), CSV (one `.csv`, up to 20,000 rows and 50 columns) and a Notion "Markdown & CSV" export (`.zip`, including nested zips Notion produces), up to 50 MB, 2,000 pages and 20,000 database rows per import, each page up to 1 MB of text; files over the limits are refused with the limit named; parsing happens on the device. |
| FR-50 | Markdown to pages. | 6 | Given Markdown files, then each becomes a page (title from YAML front matter `title`, else the first level-1 heading, else the file name without extension), folders become parent pages, content is converted with the H4 Markdown conversion (headings, lists, to-dos, quotes, code, tables as text, links), links between imported files become Commons page links, and other relative links stay as text with a warning. |
| FR-51 | CSV to a database or tasks. | 6 | Given a CSV, then the preview infers each column's type (text, number, date, checkbox, select with up to 30 values) which the person can change; "Into a new database" creates a database page with those properties and one row per line (first column as title unless chosen); "Into tasks" maps columns to title, description, status (matching by name, else Todo), assignee (username or email of a full member, else none), due date, team (handle) and decision (number), and creates tasks. |
| FR-52 | Notion export. | 6 | Given a Notion export, then pages keep their tree, titles have Notion's id suffixes removed, Notion CSV files become databases with their rows linked to the row pages Notion exported, links between exported pages become Commons links, and images and attachments are left out with "Image not imported: <name>" in place and a count in the warnings. |
| FR-53 | Preview, batches and resume. | 6 | Given parsed files, then nothing is written until **Import**; the import is created as a job and items are sent in batches (up to 50 items and 900 KB each), each validated on the server; progress is stored, so a closed tab can **Resume** from the last confirmed batch within 24 hours; an unfinished job is cancelled after 24 hours and its items kept or undone by choice. |
| FR-54 | Attribution. | 6 | Given imported items, then they are created by the importer, carry the import id, and show "Imported from Notion by Ada on 3 Jan" on the page or task; one IMPORT_COMPLETED activity event (counts) is written, not one per item; IMPORT_STARTED and IMPORT_UNDONE admin events. |
| FR-55 | Undo. | 6 | Given an import less than 7 days old and `IMPORT_DATA`, then **Undo import** moves its pages and databases to the trash (H4) and deletes its tasks that have no comments, links or history beyond creation (others are kept and listed); IMPORT_FINISHED notifies the importer when an import completes or is undone. |

### Single sign-on

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-56 | Domains. | 7 | Given the owner, then a domain (a registrable name, not a public email provider from a fixed list such as gmail.com) can be added with a random verification token, verified when a TXT record `commons-verify=<token>` exists at `_commons-verify.<domain>`, and removed; a domain verified by one workspace cannot be added to another (refused "This domain is verified by another workspace."); pending domains are re-checked by the sweep for 7 days; at most 10 domains per workspace; DOMAIN_ADDED, DOMAIN_VERIFIED, DOMAIN_REMOVED admin events. |
| FR-57 | Connection. | 7 | Given the owner, then one OpenID Connect connection can be saved with issuer URL (https; the discovery document must load from `<issuer>/.well-known/openid-configuration` and name the same issuer), client id, client secret (sealed, never shown again; "Replace secret" to change), "Create accounts for new people" (default on); the page shows the redirect URI; saving with changed values resets the test; SSO_CONFIGURED admin event (no secret in it). |
| FR-58 | Test sign-in. | 7 | Given a saved connection, when the owner runs **Test sign-in**, then a full OIDC flow runs and passes only when the returned email is at a verified domain of the workspace; the result and the email are shown and stored as `testedAt` and `testedBy`; SSO cannot be turned on before a passed test since the last change. |
| FR-59 | Turn on and sign in. | 7 | Given SSO on, then **Continue with SSO** on the sign-in and sign-up pages asks for an email and, when its domain is verified by a workspace with SSO on, starts the flow (authorization code with PKCE, `state` and `nonce`, scopes `openid email profile`, 10-minute single-use flow); otherwise "Single sign-on isn't set up for this address." |
| FR-60 | Callback checks. | 7 | Given the callback, then the ID token is validated (signature by the issuer's keys, `iss`, `aud`, `exp`, `iat`, `nonce`), the email is read from the ID token or userinfo, its domain must be a verified domain of the connection's workspace, and `email_verified: false` is refused; a failure shows a plain reason ("Your identity provider didn't confirm your email.") and writes an SSO_SIGN_IN_FAILED admin event with a reason code. |
| FR-61 | Accounts. | 7 | Given a valid SSO identity, then: an identity already linked (by issuer and subject) signs that account in; else, an account with that email asks for a one-time proof by its existing method (password with two-step, Google or GitHub) before linking (H1 rule) and then signs in; else, with "Create accounts" on, a managed account is created (name from the token, username suggested as in H1, no password) and added as MEMBER; else refused ("Ask your admin to invite you."). Every SSO sign-in writes SIGNED_IN with method SSO to the security log and an SSO_SIGN_IN admin event, and adds a MEMBER membership if the person has none (or is a guest: then refused "You're a guest in <workspace>; ask an admin to make you a member."). |
| FR-62 | Require SSO. | 7 | Given the owner and SSO on with a passed test by the person enabling, when they turn on **Require SSO**, then every full member except the owner whose email is at a verified domain can sign in only with SSO (password, Google, GitHub and "add a password" are refused with F9.4's message), their sessions not signed in with SSO end at once, SSO_ENFORCED admin event; turning it off (owner) or removing the connection ends enforcement (SSO_DISABLED). |
| FR-63 | Two-step with SSO. | 7 | Given an SSO sign-in, then Commons two-step is not asked; the SSO settings say "Your identity provider handles two-step sign-in for SSO." and the owner's own password sign-in keeps two-step. |

### Required two-step

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-81 | Turn the rule on and off. | 7 | Given the owner, when they open Organization → **Two-step**, then they can turn **Require two-step sign-in** on or off. Anyone else is refused by the server. Turning it on needs two-step on the owner's own account (otherwise the page says so and links to their settings). A dialog first says how many people do not have two-step and what happens to them. |
| FR-82 | What a person without two-step sees. | 7 | Given the rule is on and a person (Admin, Member or Guest) without two-step, then they stay signed in, and opening the workspace shows a page that names it, says why, and holds the two-step set-up. After saving their recovery codes they go straight to the page they asked for. Their other workspaces, Home and account settings keep working, and they can still leave the workspace. |
| FR-83 | Who is exempt. | 7 | Given a session started through this workspace's own SSO, then the rule does not apply to that session. An SSO session of another workspace, a password session and a Google or GitHub session are not exempt: the account needs Commons two-step. |
| FR-84 | No way around it. | 7 | Given a person the rule holds back, then the server treats them as someone without access to that workspace everywhere: tRPC, REST with their personal token, search, Home and other lists across workspaces, attachments, exports, live updates, presence and page editing. Connections already open are closed when the rule is turned on or they turn two-step off. Push, badges, digests and emails leave the workspace out. Workspace tokens, SCIM and webhooks keep working. A personal token has no sign-in session, so it is never exempt through SSO. |
| FR-85 | Turning off your own two-step. | 7 | Given a person in workspaces with the rule, when they turn off two-step, then a warning names the workspaces they will lose until it is on again. The owner of a workspace with the rule is refused: "Turn off the two-step rule in <Workspace> first." |
| FR-86 | Transferring ownership. | 7 | Given the rule is on, when the owner transfers the workspace to someone without two-step, then it is refused: "<Name> needs to turn on two-step sign-in before they can own this workspace." |
| FR-87 | Seen by managers, recorded and live. | 7 | Given the rule is on, then the members list shows the Owner and Admins **No two-step** next to those who lack it (Members and guests are never told), a change writes `TWO_STEP_REQUIRED` or `TWO_STEP_NOT_REQUIRED` to the audit log, and a change of the rule or of a person's two-step updates open tabs without a refresh. |

### SCIM

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-64 | SCIM tokens. | 7 | Given the owner and a workspace with a verified domain and a saved connection, then SCIM tokens can be created (shown once as `cmns_scim_<id>_<secret>`, hashed as FR-34; at most 3 active), listed (created, last used) and revoked; SCIM_TOKEN_CREATED and SCIM_TOKEN_REVOKED admin events. |
| FR-65 | Discovery. | 7 | Given a valid SCIM token, then `GET /api/scim/v2/ServiceProviderConfig`, `/ResourceTypes` and `/Schemas` return RFC 7643 documents declaring Users only, `patch` supported, `filter` supported (max 100 results), `bulk`, `changePassword`, `sort` and `etag` unsupported, and authentication scheme `oauthbearertoken`. |
| FR-66 | List and read users. | 7 | Given a valid token, then `GET /Users` returns the workspace's SCIM-visible users (full members at verified domains and SCIM-created users) as `ListResponse` with `startIndex` and `count` (default 100), supporting `filter` with `userName eq "<v>"`, `externalId eq "<v>"` and `emails.value eq "<v>"`; `GET /Users/{id}` returns one; `userName` is the email, `active` is true for current members, `name.givenName`, `name.familyName`, `displayName`, `emails`, `externalId`, `meta`. |
| FR-67 | Create. | 7 | Given `POST /Users` with `userName` (an email at a verified domain), then: an existing SCIM identity for that `externalId` or email returns 409 `uniqueness`; an existing account with that email is added as MEMBER (if not already a member) and notified "Added to <workspace> by your organization", without changing how it signs in; otherwise a managed account is created (no password; SSO sign-in) and added as MEMBER; the result is 201 with the user; SCIM_USER_CREATED admin event and MEMBER_ADDED activity (`via SCIM`). |
| FR-68 | Update and deactivate. | 7 | Given `PUT` or `PATCH /Users/{id}`, then `name`, `displayName` and `externalId` update the SCIM identity (and the name of a managed account); `active: false` removes the person from the workspace as a member removal does (H1 to H5 clean-up hooks), ends every session of a managed account and the sessions of other accounts that were signed in with this workspace's SSO, and writes SCIM_USER_DEACTIVATED; `active: true` restores membership as MEMBER (SCIM_USER_REACTIVATED); `DELETE /Users/{id}` deactivates and forgets the SCIM identity (204). A managed account left in no workspace is closed (the existing 30-day grace and erasure). |
| FR-69 | Protocol rules. | 7 | Given SCIM requests, then content type is `application/scim+json` (JSON accepted), errors use the SCIM error schema with `status`, `scimType` (`invalidFilter`, `invalidValue`, `uniqueness`, `mutability`, `noTarget`) and `detail`; the owner's account can never be deactivated by SCIM (403 `mutability`); each token is limited to 300 requests a minute; every write writes an admin event with `via SCIM` and the token. |

### Data retention and workspace export

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-70 | Message retention. | 8 | Given the owner, then message retention can be Forever (default), 30, 90, 365 or 730 days; a change that would delete existing messages sets `retentionStartsAt` 7 days ahead and shows F11.1's notice to the owner and a banner to managers; lengthening or Forever takes effect at once; RETENTION_CHANGED admin event. |
| FR-71 | Retention run. | 8 | Given a workspace with message retention and `retentionStartsAt` passed, then once a day the sweep deletes, in batches, messages in channels, direct and group messages older than the period, with their reactions, revisions, mentions, polls on them (closed first) and attachments (queued for file deletion), except messages that a decision was promoted from (kept, with their thread root) and scheduled messages not yet sent; conversation `lastMessageAt` and counts are corrected; a RETENTION_RUN admin event records counts per kind. |
| FR-72 | Never deleted by retention. | 8 | Given retention, then decisions, their revisions, dissent, reviews, revisits, outcomes, links, discussions and replies, pages and databases, tasks, projects and activity events are never deleted by it (tests assert counts before and after). |
| FR-73 | Admin audit retention. | 4, 8 | Given the owner, then admin audit retention is 365 (default) or 730 days; the sweep prunes older admin events daily (FR-30). |
| FR-74 | Workspace export. | 8 | Given `EXPORT_WORKSPACE` and file storage set up, then **Start export** creates a job (at most one running per workspace, 3 a day) that the sweep builds into a zip in storage: `workspace.json` (settings, members with emails, roles and teams, teams, policy and grants), `decisions/` (one JSON per decision with its full record and authority, and `decisions.csv`), `discussions/` (JSON with replies), `channels/` (public channels' messages as JSON Lines), `pages/` (workspace and locked pages as Markdown in their tree), `databases/` (CSV), `tasks.csv`, `projects.json`, `audit.csv` (the audit log within retention), and `README.md` (contents and what was left out); private channels, direct and group messages and private pages are left out; the requester gets EXPORT_READY; the download link (signed, 15 minutes, refreshed from the page) works for 7 days, then the file is deleted; WORKSPACE_EXPORTED admin event. |
| FR-75 | Export not set up. | 8 | Given no file storage, then the Data page says "Workspace export needs file storage, which isn't set up on this server." and **Start export** is absent; the audit log's large export says the same, and exports of up to 10,000 rows still download directly. |

### Across features

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-76 | Live updates. | 9 | Given any screen in F1 to F11 open in two tabs or by two people, when a change in this FRD happens (teams, members of teams, channel team sync, policy and grants, guests and grants, new audit entries, tokens, endpoints and deliveries, imports progress, domains and SSO state, SCIM changes to members, retention and exports), then the other updates within 5 seconds without a refresh, keeping drafts, focus and scroll; a guest whose grant is removed loses the item in open tabs within 5 seconds ("This was unshared with you."). |
| FR-77 | Notifications. | 9 | Given TEAM_ADDED, GUEST_EXPIRING, WEBHOOK_DISABLED, EXPORT_READY and IMPORT_FINISHED, then they respect notification kinds and workspace levels (TEAM_ADDED, EXPORT_READY and IMPORT_FINISHED count as "involves me"), link to their page, and are in-app only (no email or push except as the person's existing settings route "involves me"). |
| FR-78 | Activity events. | 9 | Given teams, guests and imports, then TEAM_CREATED, TEAM_UPDATED, TEAM_ARCHIVED, TEAM_RESTORED, TEAM_MEMBERS_CHANGED, IMPORT_COMPLETED and IMPORT_UNDONE activity kinds (subjects TEAM and IMPORT) are written in the same transaction and show in the feed; guest joins and removals reuse MEMBER_ADDED and MEMBER_REMOVED with role GUEST; nothing about tokens, webhooks, SSO, SCIM, retention or exports appears in the member-visible feed. |
| FR-79 | Export and erasure. | 9 | Given an account export, then it adds the person's teams (and lead status), guest access received (workspace, item kind, title, access, dates), personal tokens (name, prefix, scopes, workspaces, dates; never the hash), SSO connections linked (workspace, issuer, email, date), managed status, imports they ran (counts, dates) and their own admin events as actor (action, item, date); given erasure, then their personal tokens, SSO identities, SCIM identities, team memberships, grants and guest grants are deleted, admin events keep the row with actor "Former member" and no actor id, workspace tokens, endpoints and imports they created stay with "Former member" as creator. |
| FR-80 | Landing pages and changelog. | 9 | Given the release, then the Features page describes H7 (teams, permissions with authority on finalize, guests, audit log, API and webhooks, imports, SSO and SCIM, retention and export), the Security page describes SSO, SCIM, the audit log, token hashing, webhook signatures and retention, a public Developers page exists (FR-40), the Roadmap shows H7 as shipped, and the Changelog has an entry. |

## Admin events

| Area | Actions |
| --- | --- |
| Members and access | `POLICY_CHANGED`, `CAPABILITY_GRANTED`, `CAPABILITY_REVOKED`, `INVITE_CREATED`, `INVITE_REVOKED`, `GUEST_INVITED`, `GUEST_GRANT_ADDED`, `GUEST_GRANT_REMOVED`, `GUEST_EXTENDED`, `GUEST_PROMOTED`, `GUEST_REMOVED` |
| Integrations | `API_TOKEN_CREATED`, `API_TOKEN_REVOKED`, `WEBHOOK_CREATED`, `WEBHOOK_UPDATED`, `WEBHOOK_DELETED`, `WEBHOOK_SECRET_ROTATED`, `WEBHOOK_DISABLED`, `IMPORT_STARTED`, `IMPORT_UNDONE` |
| Sign-in and security | `DOMAIN_ADDED`, `DOMAIN_VERIFIED`, `DOMAIN_REMOVED`, `SSO_CONFIGURED`, `SSO_TESTED`, `SSO_ENABLED`, `SSO_DISABLED`, `SSO_ENFORCED`, `TWO_STEP_REQUIRED`, `TWO_STEP_NOT_REQUIRED`, `SSO_SIGN_IN`, `SSO_SIGN_IN_FAILED`, `SCIM_TOKEN_CREATED`, `SCIM_TOKEN_REVOKED`, `SCIM_USER_CREATED`, `SCIM_USER_UPDATED`, `SCIM_USER_DEACTIVATED`, `SCIM_USER_REACTIVATED` |
| Data | `RETENTION_CHANGED`, `RETENTION_RUN`, `WORKSPACE_EXPORTED`, `AUDIT_EXPORTED` |

The audit log's other areas (Decisions, Conversations, Knowledge, Work, and the member part of Members and access) come from activity events.

## Non-functional requirements

| ID | Requirement | Measure |
| --- | --- | --- |
| NFR-1 | Additive data change. | One migration (`20270104_enterprise`, after `20270103_intelligence`) that only adds tables, columns, enum values, indexes and CHECKs; no backfill; existing rows read unchanged; existing permission tests pass with no policy rows. Tested on a copy of the seed. |
| NFR-2 | Guests fail closed. | The scan test (no unclassified `WorkspaceMember` reads in `server/**`) and a guest matrix test (a guest with one grant of each kind calls every router's read procedures and the main mutations of every domain; only FR-20 places succeed) run in CI. |
| NFR-3 | Secrets. | No token, SCIM token, client secret, webhook secret, authorization code or ID token reaches logs, `captureError`, activity summaries, admin event details or API responses after creation; a test runs every flow with marker secrets and asserts they appear nowhere but their hashed or sealed columns. |
| NFR-4 | Fast enough. | Capability checks add under 5 ms p95 (cached per workspace and person for 60 seconds, invalidated on change); audit log pages under 500 ms p95 on 200,000 rows; API list endpoints under 400 ms p95 on 10,000 items; team mention fan-out under 200 ms for 100 members; webhook enqueue adds under 5 ms to an activity write when the workspace has no endpoints (cached flag) (seeded, in CI). |
| NFR-5 | Accessible. | New screens pass WCAG 2.2 AA in light and dark (automated check, 0 violations). Tables have captions and header scopes; filters and selects have labels; the "new events" notice and import progress use polite live regions; secrets shown once have a labelled copy button and are announced; dialogs trap focus; targets at least 24 by 24 px; "Guest" labels are text. |
| NFR-6 | Responsive. | Every new screen works at 390, 820 and 1440 px without horizontal page scroll; wide tables (audit log, deliveries, guests) become stacked rows on phones with the same information. |
| NFR-7 | Permissions on the server. | Every procedure and route checks authentication, workspace membership (full or guest-aware), the capability or owner rule on the server; hidden controls are never the only guard (tested per role, guest and token). |
| NFR-8 | $0 and dependencies. | Only free plans (PRD table); two new dependencies, `openid-client` and `undici` (MIT); no identity broker. |
| NFR-9 | Rate limits. | Shared limiter budgets per person per minute: team changes 30, mention search 120, policy and grants 20, guest invites 20, guest grant changes 60, audit list 60, audit export 5, token create 10, endpoint changes 20, test and redeliver 20, import batches 120, domain checks 10, SSO starts 10 per IP and 10 per email, SSO settings 10, retention and export 5; API and SCIM limits of FR-38 and FR-69. |
| NFR-10 | Outbound safety. | Every outbound request (OIDC discovery, token and JWKS calls, webhooks, DNS checks) has a timeout (OIDC 5 s, webhooks 10 s, DNS 3 s), refuses internal addresses (FR-46; OIDC issuers too, except the test issuer outside production), does not follow redirects for webhooks, and caps response size read (webhooks 64 KB, discovery 256 KB). |
| NFR-11 | Standards. | OIDC per OpenID Connect Core 1.0 with PKCE (RFC 7636); SCIM per RFC 7643 and RFC 7644 (Users); webhook signatures documented with a verification example; CSV per RFC 4180; OpenAPI 3.1. A SCIM conformance suite built from the RFC examples runs in CI. |
| NFR-12 | Deterministic tests. | A stand-in OIDC issuer (discovery, JWKS, authorize, token, userinfo) in `e2e/helpers/oauth-provider.mjs` and an in-process webhook receiver are used by real-database and Playwright tests; DNS lookups are injectable; no test reaches a real identity provider or the internet. |
| NFR-13 | Durable delivery. | Webhook events are written in the same transaction as the activity event (an outbox), so a committed change always has its events; a crash between commit and the first attempt is covered by the sweep. |
| NFR-14 | Attributable. | Every activity event and admin event written by H7 code names a person, a token, SCIM or the system with `via`; a test asserts no H7 write path leaves actor and via empty. |

## Permissions

| Action | Guest | Member | Admin | Owner | Notes |
| --- | --- | --- | --- | --- | --- |
| See teams, team pages, mention teams | No | Yes | Yes | Yes | |
| Create, edit, archive teams | No | `MANAGE_TEAMS` | Yes (default) | Yes | Leads manage their own team's members |
| Add a team to a channel | No | Channel stewards (H3) | Yes | Yes | |
| Set a decision's or task's owning team | No | Stewards (H2), task editors (H5) | Yes | Yes | |
| See the policy and "Your permissions" | No | Yes (read-only) | Yes (read-only) | Yes | |
| Edit the policy and grants | No | No | No | Yes | |
| "What can this person do?" | No | Self only | Yes | Yes | |
| Invite guests, change guest access | No | `INVITE_GUESTS` | Yes (default) | Yes | Private items only by people who can read them |
| Make a guest a member | No | `INVITE_GUESTS` and `INVITE_MEMBERS` | Yes | Yes | |
| Use granted channels, pages, decisions | Granted items only | Yes | Yes | Yes | FR-20 |
| See and export the audit log | No | `VIEW_AUDIT_LOG` grant | Yes (default) | Yes | |
| Personal tokens | No | `USE_API` | Yes | Yes | |
| Workspace tokens, webhooks | No | No | `MANAGE_INTEGRATIONS` (default) | Yes | |
| Revoke members' tokens for the workspace | No | No | `MANAGE_INTEGRATIONS` | Yes | |
| Imports and undo | No | `IMPORT_DATA` | Yes (default) | Yes | |
| Require two-step sign-in | No | No | No | Yes | FR-81 |
| See who lacks two-step while it is required | No | No | Yes | Yes | FR-87 |
| Domains, SSO, SCIM, retention | No | No | No | Yes | |
| Workspace export | No | No | `EXPORT_WORKSPACE` if lowered | Yes | |

## States and copy

States: "You don't have access to this page." · "Guests can't join teams." · "Teams over 100 people can't be mentioned." · "Ada is already a member." · "Email isn't set up on this server. Copy the link and send it yourself." · "This was unshared with you." · "This address can't receive webhooks." · "This domain is verified by another workspace." · "Single sign-on isn't set up for this address." · "<Workspace> requires single sign-on for acme.com addresses. Continue with SSO." · "Your identity provider didn't confirm your email." · "Ask your admin to invite you." · "Workspace export needs file storage, which isn't set up on this server."

Labels: "Guest" · "via @platform" · "via API · <token>" · "via SCIM" · "Imported from Notion by <name> on <date>" · "Finalized by <name> (<authority>)" · "Managed by <workspace>" · "Failing since <time>" · "Turned off after repeated failures" · "Test passed: signed in as <email>" · "You won't see this again."

Empty states:
- Teams: "No teams yet. Teams let you mention a group, give it a channel and see what it owns."
- Guests: "No guests. Invite someone from outside to one channel, page or decision."
- Audit log, filtered to nothing: "Nothing matches these filters."
- API tokens: "No tokens yet. Tokens let scripts and tools use Commons as you."
- Webhooks: "No endpoints yet. Webhooks tell your systems when something happens in Commons."
- Imports: "Nothing imported yet. Bring in Markdown, CSV or a Notion export."
- Shared with you (guest): "Nothing is shared with you here right now."

## Out of scope

- SAML, SCIM Groups, multi-workspace organizations, billing, Slack and Confluence import, images and files in imports, writes beyond discussions, replies and proposals, inbound webhooks, legal hold, IP allow-lists and session policies, a tamper-evident audit chain, page access by team. Several are on the TDD's January list.

## Traceability

| PRD goal | FRs and NFRs |
| --- | --- |
| 1. Teams | FR-7 to FR-13 |
| 2. Roles and permissions | FR-14 to FR-19, NFR-7 |
| 3. Guests | FR-2, FR-20 to FR-26, NFR-2 |
| 4. Audit log | FR-3, FR-4, FR-27 to FR-31, FR-73, NFR-14 |
| 5. API and webhooks | FR-32 to FR-48, NFR-3, NFR-10, NFR-13 |
| 6. Imports | FR-49 to FR-55 |
| 7. SSO, SCIM and required two-step | FR-56 to FR-69, FR-81 to FR-87, NFR-11 |
| 8. Retention and export | FR-6, FR-70 to FR-75 |
| 9. Live, accessible, exportable | FR-1, FR-5, FR-76 to FR-80, NFR-1, NFR-4 to NFR-6, NFR-8, NFR-9, NFR-12 |
