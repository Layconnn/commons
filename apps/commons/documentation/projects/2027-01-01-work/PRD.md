# PRD: Work (Horizon 5)

Status: approved for build 2026-12-31 (decisions taken under the author's delegation) · Horizon 5 · Issue #375. FRD and TDD in this folder.

This is the fourth project written under the per-horizon process agreed on 2026-12-15: one PRD, one FRD and one TDD for the whole horizon (see "December 2026 plan" in `ROADMAP-commons.md`). H5 is built on 2 January 2027 by about eleven agents working in parallel, on top of H4's first row (its migration, `PageTask`, the document store and `fractional-indexing`), so the TDD's delivery plan is shaped for that. Each feature still ships as its own issue and pull request into `dev`.

## Problem

Commons records what a team decided and why, and since H4 the thinking that produces a decision is written in Commons too. What happens after the decision is still somewhere else:

- **Follow-ups are a paragraph, not work.** A decision's "Follow-up" field says "migrate the search index, update the runbook, tell support". Nobody is assigned, nothing has a date, and nothing says when it is done. H4's action items track owners and due dates, but only inside a page.
- **Trackers forget why.** In Linear, Jira or GitHub Projects an issue says what to do, never which decision it serves. Six months later a pull request touches billing and nobody can say who agreed to it, what alternatives were weighed, or whether the decision was later replaced.
- **Decisions cannot show delivery.** A decision is "Decided" the moment it is made, whether its work shipped last week or never started. Owners cannot see progress; a lead cannot see which decisions are stuck between agreement and delivery.
- **Iterations measure tickets, not outcomes.** A sprint report says "34 issues closed". It cannot say "we delivered three decisions this cycle and the median decision took nine days from agreement to shipping", which is what a team lead actually wants to know.
- **Code has no memory of its reasons.** The link from a line of code to its pull request exists in Git; the link from that pull request to the decision behind it exists nowhere.
- **Routine bookkeeping is manual.** Moving an issue to "In review" when a pull request opens, closing it on merge, or asking a decision owner to review the outcome once the work is done are all chores someone forgets.
- **Architecture decision records live in two places.** Engineering teams keep ADRs as Markdown files in the repository; the discussion that produced them is elsewhere and the two drift.

The H5 gate says it plainly: follow-up work is tracked in Commons and links back to its decision.

## Goals and non-goals

Goals:

1. **Tasks**: a workspace tracks work as tasks with a key (`COM-42`), a title, a Markdown description, a status (Backlog, Todo, In progress, In review, Done, Canceled), a priority, an assignee, a due date and an estimate, with comments, mentions and a full history. **Every task can name the decision it serves**, and Commons asks for one.
2. **Tasks from follow-ups**: a decision's follow-up lines become tasks in two clicks; H4 action items, messages and comments become tasks in one; the task keeps a link to where it came from.
3. **Decisions show delivery**: every decision record shows its tasks, their progress, the projects serving it and the pull requests that delivered it; decision lists show a delivery chip; a decision becomes **Delivered** when its work is done and its owner is asked to review the outcome.
4. **Projects and boards**: projects group tasks toward one or more decisions, with a lead, a status and a target date; tasks show as a list or a board grouped by status, assignee or priority, with drag and drop and a keyboard path.
5. **Cycles**: optional fixed-length iterations (1 to 4 weeks) that start and end on their own, carry unfinished work over, and end with a report that measures **decision throughput** (decisions delivered, decisions advanced, time from decision to delivery, share of work tied to a decision), not just tasks closed.
6. **GitHub integration and "Why is this here?"**: a free GitHub App links pull requests, issues and commits to tasks and decisions from task keys and decision links, keeps their state in sync, and answers "why is this here?" for any pull request, issue or commit, in Commons and, when the workspace opts in, as a short comment on the pull request.
7. **Automations**: a small, safe "when this happens, if these match, then do that" rule engine for tasks, decisions, pull requests and cycles, with templates, a run log and hard limits.
8. **ADR export**: any decision downloads as a Markdown architecture decision record; a workspace exports all its decisions as numbered ADR files in a zip, or publishes them to a GitHub repository as a pull request.
9. Everything **updates live** without a refresh, works on phone, tablet and desktop in light and dark, meets WCAG 2.2 AA, and is in search, Cmd-K, notifications, "Needs you", the activity feed (where it belongs), export and erasure.

Non-goals:

- **Not a Linear clone.** No teams inside a workspace (a workspace is the team), no sub-issues, no issue relations (blocks, duplicates), no labels, no triage inbox, no roadmaps or timeline (Gantt) views, no time tracking, no SLAs, no customer requests, no project milestones or updates feed, no estimates other than points. Several are on the January list.
- No integrations other than GitHub (GitLab, Jira and Linear import are January list or later).
- No two-way issue sync: Commons does not create or edit GitHub issues; it links to them and reads their state.
- No outgoing webhooks or custom code in automations; no AI in automations (H6).
- No paid service, no GitHub Marketplace listing, no Copilot or Actions minutes used by the integration.
- No automatic decision changes: automations never finalize, supersede or edit a decision's content; they can create tasks, notify and set task fields.

## Users and jobs

- **A decision owner** wants to turn "Follow-up" into assigned tasks right after finalizing, watch them progress on the decision record, and be told when the work is done so the outcome review happens.
- **A member doing the work** wants one "My tasks" list across workspaces (including H4 action items), to update status in one keystroke, and to put the task key in a branch name so the pull request links itself.
- **A lead** wants projects on a board, a cycle that runs itself, and a cycle report that says which decisions moved, which are stuck, and how long agreement takes to become shipped work.
- **A reviewer on GitHub** wants to know, from the pull request itself, which task and decision it delivers without leaving GitHub.
- **A new engineer** reading old code wants to paste a commit or pull request link and see the decision behind it, its reasoning, and whether it was later replaced.
- **A workspace manager** wants status changes on merge, outcome nudges on delivery and a cycle summary in a channel to happen on their own, safely, with a log of what ran.
- **An architect** wants the decision record in Commons and ADR files in the repository to say the same thing without copying by hand.
- **A keyboard or screen-reader user** wants to create, move and update tasks on a board without dragging, and charts with a text table.
- **The author, operating Commons**, wants it to stay at $0, reuse Postgres, Ably, the sweep pattern and the existing GitHub sign-in identity mapping, keep working when GitHub is not configured, and be testable in CI without GitHub.

## Scope

The seven features, each a group of rows in the FRD:

| # | Feature | What ships |
| --- | --- | --- |
| 1 | Tasks | Workspace task keys (`COM-42`, prefix set by managers, old prefixes kept as aliases); create from anywhere (Tasks page, project, cycle, decision record, Cmd-K, the `C` shortcut); title, Markdown description with mentions, status, priority, assignee, due date, estimate, decision, project and cycle; a task page with a details rail, comments, history and "Why is this here?"; Tasks page (list, filters, grouping, saved views); **My tasks** across workspaces with H4 action items in the same list; notifications for assignment, mentions, comments and due dates; "Needs you" for overdue and due-today tasks; search and Cmd-K by key and title. |
| 2 | Tasks from follow-ups and decision delivery | **Create tasks from follow-ups** on a decision (lines parsed, edited, assigned, created at once), suggested right after finalizing; "Add task" on the decision record; **Convert to task** for H4 action items (one or all on a page, done state kept in step both ways) and **Create task** from a message or comment; the **Delivery** section on every decision (progress, tasks by status, projects, pull requests); a delivery chip on decision lists; **Delivered** decisions with an owner notification pointing at the outcome review; a "Decided, no plan" health measure; moving tasks to the replacement when a decision is superseded. |
| 3 | Projects and boards | Projects with name, icon, description, lead, status (Planned, Active, Paused, Completed, Canceled), target date and up to 10 decisions served; Projects page with progress; project page with overview and tasks; list and board views of tasks (grouped by status, assignee or priority) on the Tasks, project, cycle and My tasks pages; drag and drop with ordered columns and a "Move to…" keyboard path. |
| 4 | Cycles | Optional per workspace (1 to 4 weeks, start day, time zone, roll-over); current and next two cycles created and started and ended by the sweep; tasks assigned to a cycle; unfinished tasks carried over at the end; daily snapshots; a cycle page with the board and a **report**: scope, completed, carried over, a burn-up chart with a table, per-person totals, and **decision throughput** (decisions served, advanced, delivered, decided in the cycle, median days from decided to delivered, share of completed work tied to a decision); a cycles overview with the last six cycles' trend. |
| 5 | GitHub integration and "Why is this here?" | A **GitHub App** (free) connected per workspace by a manager (install flow verified with the installer's GitHub authorization); webhooks verified with a secret and de-duplicated; pull requests, issues and commits linked from task keys (title, branch, body, commit message) and from Commons decision links in pull request and issue bodies; state kept in sync (open, draft, in review, merged, closed); manual links by URL that work even without the App; GitHub authors matched to members through H1's GitHub sign-in identity; "Copy branch name"; **Why is this here?** on every task and as a lookup page (paste a pull request, issue or commit URL or a commit SHA); an opt-in **pull request comment** that names the task and decision with a link (never the reasoning). |
| 6 | Automations | Rules per workspace (managers): **When** (task created, status changed, assigned, overdue; decision finalized, delivered, superseded; pull request opened, ready for review, merged, closed; cycle ended) **If** (up to 5 conditions, all must match) **Then** (up to 5 actions: set status, assign, set priority, move to project, add to cycle, create tasks from follow-ups, notify, post in a channel, comment); templates; a run log; loop, rate and failure limits; run in-process after the change, with the sweep as the safety net. |
| 7 | ADR export | Workspace decision numbers (existing decisions numbered by creation); **Download as ADR** on every decision (Markdown with front matter: status, date, deciders, context, decision, consequences, alternatives and options, assumptions, dissent, delivery, links); **Export ADRs** as a zip with an index; **Publish to GitHub** as a pull request to a chosen repository and folder, updated in place on re-publish. |

Across all features:

- **Permissions** are checked on the server for every action (FRD Permissions table). Tasks, projects and cycles are visible to every workspace member; GitHub connection, cycle settings, automations and ADR publishing are for managers.
- **Rate limits** on every new mutation with the shared limiter; webhooks and sweeps are protected by secrets, not sessions.
- **Activity events** for task creation, completion and deletion, projects created and changed status, cycles started and completed, decisions delivered, GitHub connected and disconnected, and automations created or disabled; never one per field edit.
- **Search** finds tasks (by key, title and description) and projects; Cmd-K opens a task by key and creates one.
- **Notifications** for tasks assigned to you, mentions and comments on tasks, tasks due, decisions delivered (owner) and automation notices, respecting notification kinds and workspace levels.
- **Live by default:** every new screen updates in all tabs and devices without a refresh, including state changes that arrive from GitHub webhooks and automations.
- **Accessibility:** WCAG 2.2 AA in light and dark, phone (390 px), tablet (820 px) and desktop (1440 px).
- **Export and erasure**, **landing pages** (Features, Roadmap, Changelog at release) and **canvas Built boards** for the new screens.

Deferred (January list in the TDD): labels, sub-tasks and task relations, task templates, attachments on tasks, recurring tasks, reminders on tasks, a triage inbox, project milestones and status updates, roadmap and timeline views, task properties in H4 databases, outgoing webhooks and Slack-style integrations, GitLab, Linear and Jira import, a browser extension that shows "Why is this here?" inside GitHub's blame view, ADR import from a repository, automation dry runs, scheduled automations ("every Monday"), cycle goals, and AI planning (H6).

## Why a GitHub App, and what stays free

| Option | Cost | Fit | Verdict |
| --- | --- | --- | --- |
| **GitHub App with webhooks** | Free on every GitHub plan, for public and private repositories | Installed per account or organization on chosen repositories; one webhook URL for all installations, signed with a secret; short-lived installation tokens for the few API calls (repository list, pull request comments, commit lookup, ADR pull requests); fine-grained permissions | **Chosen** |
| Reuse the H1 sign-in OAuth app | Free | OAuth apps have no webhooks; repository access would need a user's token stored per person, with broad `repo` scope | Rejected: identity only, as H1 decided (no provider tokens stored) |
| Per-repository webhooks added by hand | Free | No API access (no comments, no commit lookup, no ADR pull requests); each repository set up manually | Rejected; manual links cover "no App" |
| Polling GitHub's API | Free within rate limits | Slow, costs requests per repository, needs tokens | Rejected |
| A hosted integration platform (Zapier, Pipedream) | Paid beyond small free tiers | Another account and data path | Rejected |

The H1 OAuth app (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`) stays exactly as it is, for sign-in only. H5 adds a separate GitHub App the author creates once (steps in the TDD, Rollout). H1's stored GitHub identity (`OAuthAccount`, provider user id) is reused to show which member authored a pull request.

**Without the App's environment variables Commons still works**: GitHub settings say "GitHub isn't set up on this server yet", manual links by URL still attach pull requests, issues and commits to tasks and decisions, "Why is this here?" answers for those links, and ADR download and zip export work. Only automatic linking, state sync, pull request comments, commit lookup and ADR publishing need the App.

## Automations: the safe engine

Automations are data, not code: a trigger from a fixed list, conditions from a fixed list compared with fixed operators, and actions from a fixed list, each validated with zod when saved and again when run. They run inside Commons:

- Every change that can trigger a rule writes a **work event** in the same database transaction (an outbox). Right after the response, the same function processes the workspace's new events (Next.js `after()`); a 10-minute GitHub Actions sweep processes anything left. No queue service is added and QStash's daily quota stays for H3 reminders.
- Each rule runs at most once per event (a unique run row); actions caused by a rule carry a depth, and nothing runs beyond depth 3, so rules cannot loop.
- A workspace runs at most 300 rule actions an hour; a rule that fails five times in a row turns itself off and tells managers.
- Changes made by a rule are attributed to "Commons automation · <rule name>" in history and activity, so nobody wonders who moved their task.

## Free plan limits checked (31 December 2026)

| Service | Free limit | H5 use at test-team scale (5 to 10 people, 2 to 5 repositories) | Headroom |
| --- | --- | --- | --- |
| GitHub App and webhooks | Free; installation API limit 5,000 requests an hour; webhook payloads up to 25 MB, 10-second response deadline | About 50 to 300 webhook deliveries a day; under 100 API calls a day (comments, commit lookups, repository lists, ADR publishing) | Very large |
| Vercel Hobby | Function invocations and duration within Hobby limits | One short invocation per webhook delivery (answered in well under 10 seconds), per task change and per sweep call | Fine at test-team scale |
| Neon (tasks, links, events, snapshots) | 0.5 GB storage | About 10 to 30 MB a year: tasks and comments, links with minimal fields (no code or bodies), work events and runs pruned after 30 days, delivery ids after 7 days, one snapshot row per cycle per day | Comfortable alongside H4 |
| Ably (live updates) | 6 million messages a month, 200 concurrent connections | Content-free notices for task, project, cycle, GitHub and automation changes: about 50,000 to 150,000 a month | Comfortable alongside H3 and H4 |
| Upstash Redis (rate limits) | 500,000 commands a month | About 30,000 extra commands a month | Comfortable |
| GitHub Actions (10-minute work sweep) | Free for the public repository | 144 short runs a day | Comfortable |
| npm packages | — | `fflate` (MIT) for the ADR zip; GitHub calls use `fetch` and Node's `crypto` (no Octokit) | $0 |

New setup for the author: **one GitHub App and six environment variables**, all optional (TDD, Rollout). The work sweep reuses `DIGEST_RUN_SECRET`. No other account or service.

## Success measures

- A decision with four follow-up lines becomes four assigned tasks in one dialog right after finalizing; its record shows "0 of 4 done"; finishing the last task in another tab shows "Delivered" without a refresh and the owner gets one notification linking to the outcome review. Checked by real-database and browser tests.
- A pull request titled "COM-42 Add search index" (simulated webhook in CI, signed with the test secret) links to task COM-42, moves it to In progress with the template rule on, and to Done when merged with "Fixes COM-42"; the decision's Delivery section lists the pull request as merged live. A replayed delivery changes nothing.
- Pasting the pull request's URL or its merge commit SHA into "Why is this here?" shows the task, the decision (question, status, outcome, owner, date) and where the decision came from; a member of another workspace sees nothing.
- An unsigned or wrongly signed webhook is refused with 401 and stores nothing (real-database test).
- With no GitHub variables set, the GitHub settings explain how to set it up, manual links work, and every other H5 feature passes its tests (CI runs this way).
- A two-week cycle ends on its own: unfinished tasks move to the next cycle, the report freezes, and it shows decisions delivered and the median days from decided to delivered (real-database test with a fixed clock).
- Two rules that would trigger each other stop at depth 3; a rule that fails five times turns off and managers are notified (real-database tests).
- A workspace's ADR zip contains one `NNNN-slug.md` per decision and a `README.md` index; each file matches the record (status, superseded-by links, options matrix) in a snapshot test.
- A board of 500 tasks loads in under 300 ms on the server; the webhook handler answers in under 1 second (p95, seeded, in CI).
- New screens pass WCAG 2.2 AA in light and dark (the existing automated check) at phone, tablet and desktop widths; every board action works by keyboard.
- Running cost stays $0.

## Constraints

- **Budget:** $0. One new open-source package (`fflate`, MIT). No Octokit, no paid GitHub features, no queue service.
- **Live updates stay content-free:** notices carry ids, never titles or text.
- **Data:** one additive migration (`20270102_work`) after H4's `20270101_knowledge`, with one backfill (decision numbers). Production migrations go through `migrate-production.yml` with the author's approval.
- **GitHub data is minimal:** Commons stores a linked pull request's or issue's number, title, state, URL, branch, author login and dates, and a commit's SHA, first message line and URL. It never stores code, diffs, pull request bodies or tokens; bodies are read only to find task keys and decision links.
- **Permissions:** today's workspace roles. Every member reads and edits tasks and projects; managers handle settings, GitHub, automations and ADR publishing.
- **Accessibility:** WCAG 2.2 AA; boards have a keyboard and screen-reader path for every drag; charts have a table.
- **Process:** one issue and pull request per TDD row into `dev`, merged when all checks pass; live updates tested in each pull request.

## Risks and open questions

Product decisions were delegated by the author and are recorded here as **decided**.

- **Schedule (risk).** Seven features in one build day across about eleven agents. Row 1 lands the schema, validators, the event outbox, numbering, delivery calculation, stubs, live rules and slot lists first, so the other rows own separate files. What does not fit goes to the January list rather than slipping the horizon.
- **Depends on H4 row 1 (risk).** H5 row 1 builds on H4's migration (`PageTask`), `editPageDoc` and `fractional-indexing`. If H4 row 1 has not merged, H5 row 1 waits for it. The "Convert to task" buttons inside H4's meeting panel and My action items wait for H4 row 11; the server side ships regardless.
- **One workspace is one team (decided).** No teams inside a workspace in H5. Keys, cycles and automations are per workspace. Teams come with H7 permissions if test teams ask.
- **Task keys (decided).** Keys are `<PREFIX>-<number>`, numbers never reused. The prefix is 2 to 5 capital letters or digits starting with a letter, proposed from the workspace name and changeable by managers; old prefixes stay as aliases so old branch names and pull requests still resolve. Two workspaces connected to the same GitHub installation cannot share a prefix.
- **Every task serves a decision, gently (decided).** A task may have no decision, but the create form puts the decision field first with "Which decision does this serve?", project tasks default to the project's decision, lists can filter "No decision", and the cycle report shows the share of work without one. Requiring a decision would push small chores out of Commons.
- **Delivery is counted from tasks (decided).** A decision's delivery counts tasks whose decision is that decision. Projects show the decisions they serve, and a task created in a project that serves exactly one decision gets it by default. A decision is **Delivered** when it is decided, has at least one Done task, and every task is Done or Canceled; reopening a task clears it.
- **Delivered is not an outcome (decided).** Delivered means the work shipped; whether it worked is H2's outcome review. On delivery the owner is notified and the outcome review is suggested; the decision's status does not change.
- **Superseded decisions (decided).** Open tasks of a superseded decision show "Decision replaced"; the owner or a manager can move them to the replacement in one action. Nothing moves automatically.
- **Action items stay in pages (decided).** Converting an H4 action item creates a task linked to the to-do; ticking either one updates the other. Unconverted action items show in My tasks with an "Action item" badge, so a member has one list.
- **Cycles are optional and automatic (decided).** Off by default. When on, cycles start and end at 00:00 in the workspace's chosen time zone; unfinished tasks roll over unless turned off. Cycle length changes apply from the next cycle.
- **Decision throughput (decided).** The report counts, for the cycle's dates: decisions served (any task in the cycle), advanced (a task completed), delivered (became Delivered), decided (finalized), median days from decided to delivered for those delivered, and the share of completed tasks tied to a decision. This is Commons' edge over Linear's velocity charts.
- **GitHub App, not OAuth (decided).** See the table above. The installer's GitHub authorization is used once to confirm they can access the installation, then dropped; installation tokens are created per use and never stored.
- **Which GitHub events (decided).** Pull requests, pushes (commit messages) and issues; installation events. Commits are linked only when their message names a task key; other commits are not stored. Bodies are scanned and discarded.
- **Closing keywords (decided).** "fixes", "closes", "resolves" (and their forms) before a task key mark a link as closing; merging a closing pull request moves the task to Done only through a rule (the "Mark tasks Done when a closing pull request merges" template is offered when GitHub is connected).
- **Pull request comments are opt-in (decided).** Off by default per connection. The comment names task keys and titles and the decision's question and status with a Commons link that only members can open; never the reasoning, the quote or any private source, because repositories may be public.
- **"Why is this here?" scope (decided).** Commons answers for pull requests, issues and commits it knows, and for unknown commits in connected repositories by asking GitHub which pull request contains them. Line-level blame from GitHub's UI (a browser extension) is on the January list.
- **Automations are managers' (decided).** Members see rules and their log; managers create and edit them. Rules act as "Commons automation", checked against the current state (an assignee must still be a member; a channel must still be public and not archived). No outgoing webhooks or code.
- **ADR numbering (decided).** Decisions get a workspace number (existing ones by creation order, in the migration), used for ADR file names (`0007-use-postgres-for-search.md`) and shown on the record as "Decision 7". ADRs can be exported for every decision type; the mapping per type is in the FRD.
- **ADR publishing writes to a repository (decided).** Only managers publish, only to a repository the App can write to, always as a pull request on a `commons/adrs` branch (never to the default branch). The dialog warns that files will be visible to everyone who can read the repository, and offers to leave out people's names.
- **Losing workspace access (decided).** A member removed from a workspace is unassigned from its open tasks (history keeps who it was); rules they created keep running under "Commons automation"; their comments stay.
- **Webhook abuse (risk).** The webhook URL is public. Signatures are checked before anything is parsed, deliveries are de-duplicated, payloads over 5 MB are refused, and processing per delivery is bounded. Without the secret configured the route answers 503 and stores nothing.
- **GitHub outages and missed deliveries (risk).** GitHub redelivers failed deliveries for a while; manual "Refresh" on a link re-reads it through the API; the January list has a periodic re-sync.
