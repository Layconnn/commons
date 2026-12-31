# FRD: Work (Horizon 5)

Status: approved for build 2026-12-31 (decisions taken under the author's delegation). Next: TDD, then the build on 2 January 2027.

## Summary

The [PRD](./PRD.md) turns decisions into tracked work. This FRD fixes the features testably:

- **Tasks** with keys, statuses, assignees, due dates, comments and history, every one able to name the decision it serves.
- **Tasks from follow-ups** and **decision delivery**: follow-up lines, action items, messages and comments become tasks; decisions show progress and become Delivered.
- **Projects and boards.**
- **Cycles** with reports that measure decision throughput.
- **GitHub integration** and **"Why is this here?"**.
- **Automations**: a small, safe rule engine.
- **ADR export**: Markdown files, a zip, and a pull request to GitHub.

The decisions in the PRD's Risks are final for this build.

Words used here:
- **Task:** a unit of work in a workspace, identified by its **key** (`<PREFIX>-<number>`, for example `COM-42`).
- **Open task:** status Backlog, Todo, In progress or In review. **Closed:** Done or Canceled.
- **Decision served:** the decision a task names (`decisionId`). A task has at most one.
- **Delivery:** the tasks serving a decision and their progress. **Progress** is Done tasks over tasks that are not Canceled.
- **Delivered:** a decided decision with at least one Done task whose every task is Done or Canceled.
- **Project:** a named group of tasks with a lead, status, target date and up to 10 decisions served.
- **Cycle:** a fixed-length period of a workspace (1 to 4 weeks); tasks can be planned into one.
- **Link:** a GitHub pull request, issue or commit attached to a task or a decision.
- **Connection:** a GitHub App installation connected to a workspace.
- **Rule:** an automation: trigger, conditions, actions. A **run** is one rule handling one event.
- **Work event:** a recorded change that rules can react to.
- **Manager:** a workspace OWNER or ADMIN (today's matrix). **Member:** anyone in the workspace.
- **Visible:** Commons is open and the page is visible (not a hidden tab).

## Flows

**F1. Create a task**
1. **New task** on the Tasks page, a project, a cycle, a decision record ("Add task"), Cmd-K ("New task"), or the `C` key on any of those pages (not while typing) opens the task form as a dialog (a full-screen sheet on phones).
2. The form shows, in order: **Which decision does this serve?** (decision picker, prefilled from the context; "No decision" allowed), title, description (Markdown, mentions), then a row of chips: status, priority, assignee, due date, estimate, project, cycle. Context fills what it can (a project fills the project and, when the project serves exactly one decision, the decision; a cycle fills the cycle; a status column fills the status).
3. **Create** (or Ctrl/Cmd+Enter) creates it, shows a toast "COM-42 created" with **Open**, and keeps the dialog open with "Create more" checked.

**F2. Tasks page and My tasks**
1. Sidebar **Tasks** (workspace) opens the Tasks page: tabs **All**, **Active** (open, not Backlog), **Backlog**, plus saved views; a filter bar (status, assignee incl. "Me" and "No one", priority, decision incl. "No decision", project, cycle, due: overdue, this week, no date); **Group by** status (default), assignee, priority, project or decision; **Sort** by manual order, priority, due date, created or updated; **List** or **Board** view.
2. Rows show key, priority icon (with text for assistive technology), title, decision chip, project, cycle, assignee avatar, due date and a pull request icon when linked. Keyboard: Up/Down move focus, Enter opens, `S` status, `P` priority, `A` assignee, `D` due date open a menu on the focused row.
3. Sidebar **My tasks** (global) lists open tasks assigned to me across workspaces, plus my unconverted H4 action items (badge "Action item"), grouped Overdue, Today, This week, Later, No date. **Done** on a row closes it.
4. Save the current filters as a view (H2 saved views, page Tasks).

**F3. A task's page**
1. Opening a task shows its page: breadcrumbs (workspace › project), key with **Copy key**, title (edit in place), description (Markdown editor, edit in place), and a details rail (status, priority, assignee, due date, estimate, decision, project, cycle, created by, source). On phones the rail is above the description, collapsed to one line.
2. **Why is this here?** panel: the decision served (number, question, status, outcome when decided, owner, decided date, a 280-character excerpt of the rationale or first template field, delivery progress) and where the decision came from (discussion, page, message, poll; private sources follow the H2 to H4 rules), then the task's own source (follow-up, action item, message, comment). Without a decision: "This task doesn't say which decision it serves. Choose one."
3. **GitHub** section: linked pull requests, issues and commits with state; **Add link** (paste a URL); **Copy branch name** (`com-42-add-search-index`).
4. **Activity** below: comments and history in time order (toggle "Comments only"). History lines: "Ada changed status from Todo to In progress · 2h", "Commons automation · Move to In progress on PR changed status…", "Pull request #118 linked by GitHub".
5. Menu: Copy link, Delete (creator or manager; confirmation names the key).

**F4. Comment on a task**
1. Comment box at the bottom (Markdown, `@` mentions); Ctrl/Cmd+Enter sends.
2. Own comments: Edit ("(edited)"), Delete ("This comment was deleted.").

**F5. Tasks from a decision's follow-ups**
1. On a decision record whose follow-up text (GENERAL type "Follow-up", or any type's last list in its template fields) has lines, **Create tasks from follow-ups** opens a dialog listing one draft per line (bullets, numbers and checkboxes stripped; empty lines and lines already turned into tasks skipped).
2. Each draft has an include checkbox, an editable title, assignee (default: none; "Assign all to the owner" shortcut), due date, and a shared project and cycle choice. **Create N tasks** creates them serving the decision.
3. Right after a member finalizes a decision with follow-up lines and no tasks, the record shows a banner to them and to the owner: "Turn the follow-ups into tasks?" with **Create tasks** and **Not now** (remembered per person and decision).
4. **Add task** in the Delivery section creates a single task serving the decision (F1).

**F6. Decision delivery**
1. Every decision record has a **Delivery** section: progress bar with text ("3 of 5 done · 1 canceled"), counts per status, the task list (key, title, assignee, status, due date), projects serving the decision, and pull requests linked to its tasks or to the decision (state, repository, number, title, author).
2. Decision lists, the decision timeline and Home's "Decided this week" show a chip: "No tasks", "2/5 tasks", "Delivered".
3. When a decision becomes Delivered, its record shows "Delivered on 4 Jan" and the owner gets a notification: "All work for "<question>" is done. Record the outcome when it's time." linking to the outcome review.
4. A superseded decision with open tasks shows "This decision was replaced. 3 open tasks still point at it." with **Move tasks to the new decision** (owner or manager).

**F7. Convert action items, messages and comments**
1. In an H4 page's **From these notes** panel and in **My action items**, each action item has **Convert to task**; the panel has **Convert all**. The task gets the item's text as title, its owner as assignee, its due date, and its "Follow-up for" decision. The to-do shows a task chip (`COM-51`).
2. Ticking the to-do closes the task (Done); unticking reopens it (Todo); closing the task ticks the to-do; reopening unticks it.
3. A message's or comment's menu has **Create task**: the form opens with the text (first 200 characters) as title, the quote kept as the source, and the decision prefilled when the comment's discussion produced exactly one decision.

**F8. Projects**
1. Sidebar **Projects** opens the Projects page: cards or rows with icon, name, status, lead, target date, progress ("12 of 20 tasks"), and the decisions served. Filters: status, lead. **New project** opens a dialog: name, icon, description, lead, status, target date, decisions (picker, up to 10).
2. A project's page: header (icon, name, status menu, lead, target date), **Overview** (description, decisions with their delivery chips, progress by status, overdue count) and **Tasks** (list or board, filters as F2).
3. Completing a project with open tasks asks: "Move 4 open tasks to Canceled, leave them open, or move them to another project?"

**F9. Boards**
1. Board view (Tasks, project, cycle, My tasks): one column per value of the grouping (status: Backlog, Todo, In progress, In review, Done; Canceled hidden unless shown; assignee: one per member plus "No one"; priority: one per level), each with a count and **+**.
2. Cards show key, title, priority, assignee, due date, decision chip and pull request state.
3. Drag a card to another column to change the grouped field, or within a column to reorder (manual sort). Keyboard: focus a card, **Space** picks it up, arrows move it, **Space** drops, **Esc** cancels, each step announced ("COM-42, In progress, position 2 of 5"); a card's menu also has **Move to…**.
4. Columns scroll inside the board region; on phones the board shows one column at a time with a column switcher.

**F10. Cycles**
1. A manager turns on **Cycles** in workspace settings: length (1, 2, 3 or 4 weeks), start day (Monday to Sunday), time zone (defaults to theirs), "Move unfinished tasks to the next cycle" (on). Commons creates the current cycle (starting on the most recent start day) and the next two.
2. Sidebar **Cycles** opens the overview: **Current** (dates, days left, progress, decision throughput so far), **Upcoming** (planned scope), **Past** (completed with key figures), and a trend of the last six cycles (decisions delivered and tasks completed, with a table).
3. A cycle's page: header ("Cycle 7 · 5 to 18 Jan · 6 days left"), **Tasks** (board or list) and **Report**.
4. Task form and rail have a cycle chip: Current, Next, or any upcoming cycle.
5. At a cycle's end (00:00 in the workspace's cycle time zone on the end day) its open tasks move to the next cycle (when on), the report freezes and a CYCLE_COMPLETED activity is written; the next cycle starts.

**F11. Cycle report**
1. Totals: scope at start, added during the cycle, completed, canceled, carried over; completion percentage.
2. Burn-up chart: scope and completed per day, with **Show as table**.
3. **Decision throughput**: decisions served, advanced, delivered, decided in the cycle, median days from decided to delivered (for decisions delivered in the cycle), share of completed tasks tied to a decision; the list of decisions delivered with their lead times.
4. Per person: assigned, completed.

**F12. Connect GitHub**
1. Workspace settings → **GitHub**: without the App configured on the server: "GitHub isn't set up on this server yet. You can still paste GitHub links into tasks and decisions." With it, managers see **Connect GitHub**.
2. **Connect GitHub** sends them to GitHub to install the App on an account or organization and choose repositories, and to authorize Commons once; GitHub sends them back to the settings page with "Connected to <account>: 3 repositories."
3. The settings list connections (account, repositories, connected by, date), with **Manage on GitHub** (repository choice), **Post "Why is this here?" comments on pull requests** (off), **Disconnect**.

**F13. Link work to GitHub**
1. A pull request whose title, branch name or description names a task key (`COM-42`) links to that task; a commit whose message names a key links to it; an issue whose title or description names a key links to it; a pull request or issue whose description contains a Commons decision link links to that decision.
2. "Fixes COM-42", "closes COM-42" or "resolves COM-42" (any case and tense) marks the link as closing.
3. Links show the current state (Open, Draft, In review, Merged, Closed; issues Open or Closed; commits as the short SHA), update as GitHub reports changes, and disappear when the key is removed from the pull request or issue.
4. **Add link** on a task or decision accepts any GitHub pull request, issue or commit URL (with or without the App). With the App and access to the repository, its title and state are read; otherwise the link shows the repository and number only.

**F14. Why is this here?**
1. Sidebar menu or Cmd-K → **Why is this here?** opens a lookup page with one field: "Paste a pull request, issue or commit link, or a commit SHA". Pasting a GitHub URL into Cmd-K offers the same action.
2. The answer lists each match in workspaces the member belongs to: the link, the task(s) (key, title, status, assignee), and for each the decision chain (F3 step 2). A commit that is not linked but belongs to a pull request in a connected repository is resolved through that pull request.
3. No match: "Commons has no record of this yet. Put a task key like COM-42 in the pull request title or branch, or add the link to a task."
4. With comments on, a linked pull request gets one comment from the App, kept up to date: "**Why is this here?** This pull request delivers COM-42 Add search index, for decision 7 "Use Postgres for search" (Decided). Open in Commons → <link>". Removing every link edits it to "This pull request is no longer linked to Commons."

**F15. Automations**
1. Sidebar **Automations** (workspace): the rule list (name, plain-language summary, on or off, last run, runs in the last 30 days), **New rule** and **From a template** (managers).
2. The builder reads as a sentence: **When** <trigger> **if** <conditions> **then** <actions>, with a live summary ("When a pull request is merged, if it closes the task, then set status to Done"). Validation errors show inline.
3. Each rule has a **Log** tab: the last 100 runs (time, event, subject, outcome Done, Skipped or Failed, and the reason).
4. Templates: "Move tasks to In progress when a pull request opens"; "Mark tasks Done when a closing pull request merges"; "When a decision is decided, create tasks from its follow-ups"; "When a decision is delivered, ask its owner to review the outcome"; "Assign unassigned tasks to the decision's owner"; "When a cycle ends, post its report in a channel". Connecting GitHub offers to turn on the first two.

**F16. ADR export**
1. A decision record shows "Decision 7" by its title and has **Download as ADR** in its menu: a `.md` file named `0007-<slug>.md`.
2. Decisions page → **Export ADRs**: choose types (all, or a subset), statuses (Decided and Superseded by default; Proposed optional), "Include people's names" (on); **Download zip** gives `adr/` with one file per decision and `README.md`.
3. Managers with a GitHub connection that can write to a repository see **Publish to GitHub**: repository, folder (`docs/adr`), "Include people's names" (off), a warning "These files will be visible to everyone who can read <repo>." **Publish** opens (or updates) a pull request "Update architecture decision records from Commons" on the branch `commons/adrs` and shows its link.

## Functional requirements

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Create a task. | 1 | Given a member, when they create a task with a title (1 to 200 characters), then it exists in the workspace with the next number, the creator, status Todo (or the context's status), priority None, and the given fields; a TASK_CREATED activity event and a TASK_CREATED work event are written in the same transaction. |
| FR-2 | Task keys. | 1, 5 | Given a workspace, then its prefix is 2 to 5 characters (A to Z and 0 to 9, starting with a letter), proposed from the workspace name on first use (letters of the first word, up to 3, padded from the next words; "WS" if none); a key is `<PREFIX>-<number>`; numbers start at 1 and are never reused; managers can change the prefix, after which old prefixes resolve as aliases everywhere (Cmd-K, search, GitHub). Changing to a prefix used by another workspace on the same GitHub installation is refused. |
| FR-3 | Task fields. | 1 | Given an editor (any member), then title (1 to 200), description (Markdown up to 20,000 with mentions), status, priority (None, Urgent, High, Medium, Low), assignee (a member or no one), due date (a day), estimate (none, 1, 2, 3, 5 or 8 points), decision (a non-deleted decision of the workspace or none), project (of the workspace or none) and cycle (current or upcoming of the workspace, or none) can be set; each change is one TaskEvent in history with the actor, old and new value. |
| FR-4 | Status timestamps. | 1, 4 | Given status changes, then `startedAt` is set the first time a task enters In progress or In review, `completedAt` when it enters Done and cleared when it leaves Done, `canceledAt` likewise for Canceled; entering Done or Canceled writes TASK_COMPLETED or nothing respectively in activity (Canceled is history only); every status change writes a TASK_STATUS_CHANGED work event with from and to. |
| FR-5 | Tasks page. | 1 | Given the Tasks page, then it lists the workspace's tasks with the tabs, filters, grouping and sorts of F2, 50 rows at a time (cursor), on the server; "Manual" sort follows the board position within each status. |
| FR-6 | Quick edits. | 1 | Given a focused row or card, then `S`, `P`, `A` and `D` open status, priority, assignee and due date menus (listboxes, filterable), and a change applies without opening the task; every row action is reachable by keyboard. |
| FR-7 | Saved views for tasks. | 1 | Given the Tasks page, then the H2 saved views store and restore its filters, grouping, sort and view (list or board) with page Tasks, up to the existing per-member limit. |
| FR-8 | My tasks. | 1, 2 | Given a member, then My tasks lists their open tasks across workspaces and their unconverted open H4 action items, grouped Overdue, Today, This week, Later, No date in their time zone; **Done** closes a task (status Done) or ticks an action item; list or board (by status, action items in a separate "Action items" column). |
| FR-9 | Delete a task. | 1 | Given the task's creator or a manager, when they delete it after confirming, then it, its comments, history and links are removed, a TASK_DELETED activity event is written, its number is not reused, and links pointing at its key from GitHub no longer resolve ("Task not found"). |
| FR-10 | Assignment notification. | 1 | Given a task assigned (by a person or a rule) to a member other than the actor, then they get one TASK_ASSIGNED notification per assignment, linking to the task; reassigning back and forth within 60 seconds notifies at most once (dedupe). |
| FR-11 | Due notifications and Needs you. | 1 | Given an open task with an assignee and a due date, then on the due day after 08:00 in the assignee's time zone they get one TASK_DUE notification (within the sweep interval); "Needs you" shows a TASK item for each of their open tasks due today or overdue, with **Done** and **Open**, ranked with the other items by due date. |
| FR-12 | Mentions. | 1 | Given a mention of a member in a task description or comment, then they get one TASK_MENTION notification per mention (not the author; new mentions only on edit). |
| FR-13 | Search and Cmd-K. | 1 | Given a search, then tasks match by key (exact, including aliases), title (weight A) and description (weight B), as type "Task" with key, status and a snippet; Cmd-K opens a task when the query is a key, lists matching tasks, and offers "New task". |
| FR-14 | Task page. | 1 | Given a task, then its page shows F3's header, rail, description, Why panel, GitHub section and activity; title and description edit in place with a visible save state; a deleted task's URL shows "This task was deleted." |
| FR-15 | Comments. | 1 | Given a member, then they comment on a task (1 to 4,000 characters of Markdown), edit and delete their own comments, and managers delete any; the assignee, the creator and earlier commenters get TASK_COMMENT (not the author; one per task until read). |
| FR-16 | History. | 1, 6 | Given any change to a task's fields, a link added or removed, or a rule's action, then history shows it with the actor ("Commons automation · <rule>" for rules, "GitHub" for webhook links), old and new values, and time; history is never edited. |
| FR-17 | Decision served. | 1, 2 | Given the task form or rail, then the decision picker searches the workspace's decisions by number and question; choosing a superseded decision asks "This decision was replaced by "<question>". Link the new decision instead?"; the field is first in the form with the label "Which decision does this serve?". |
| FR-18 | Follow-up candidates. | 2 | Given a decision, then its follow-up candidates are the non-empty lines of its follow-up text (GENERAL: the `followUp` column; other types: none unless the template field's value contains list lines, in which case its list lines) with list markers (`-`, `*`, `+`, `1.`, `1)`, `[ ]`, `[x]`) and surrounding spaces removed, each up to 200 characters, excluding lines already turned into a task of this decision (same normalized text). |
| FR-19 | Create tasks from follow-ups. | 2 | Given a member and chosen candidates, when they create them, then one task per candidate exists serving the decision with `sourceKind` FOLLOW_UP and the line as `sourceQuote`, with the chosen assignees, due dates, project and cycle, in one transaction, idempotently (pressing twice creates each once). |
| FR-20 | Suggest after finalizing. | 2 | Given a decision just finalized that has follow-up candidates and no tasks, then the finalizer and the owner see the banner of F5.3 on the record until they create tasks, dismiss it ("Not now", per person and decision) or the decision gets a task. |
| FR-21 | Delivery section. | 2 | Given a decision record, then **Delivery** shows progress (Done over not Canceled), counts per status, the tasks serving it (open first, by status then position), the projects that list it, and pull requests linked to those tasks or to the decision, with state; it updates within 5 seconds of any task, project or link change, without a refresh. |
| FR-22 | Delivery chip. | 2 | Given decision lists (Decisions page, saved views, timeline, Home "Decided this week", search results), then each decision shows "No tasks", "<done>/<total> tasks" or "Delivered", computed for the page of decisions in one grouped query. |
| FR-23 | Delivered. | 2 | Given a decided, not superseded decision, when a change makes it have at least one Done task and every task Done or Canceled, then `deliveredAt` is set, a DECISION_DELIVERED activity and work event are written, and the owner (or the creator when there is no owner) gets one DECISION_DELIVERED notification linking to the outcome review; when a task of it is reopened or a new open task is added, `deliveredAt` is cleared (no notification). |
| FR-24 | Decided, no plan. | 2 | Given decision health (H2), then a sixth measure **Decided, no plan** counts decisions decided more than 7 days ago, not superseded, not of type Policy, with no tasks; it filters the Decisions page (`health=decided-no-plan`) and shows on Home's health cards. |
| FR-25 | Move tasks to a replacement. | 2 | Given a superseded decision with open tasks, when its owner or a manager moves them, then every open task now serves the replacement decision (history per task), delivery of both decisions recomputes, and closed tasks stay with the old decision. |
| FR-26 | Convert action items. | 2 | Given an open H4 action item on a page the member can read, when they convert it (or convert all on the page), then a task exists with the item's text (up to 200) as title, its owner as assignee (if a member), its due date, its "Follow-up for" decision, `sourceKind` ACTION_ITEM with the page and block; the to-do gains the task's id (shown as a key chip) through the document store; converting again returns the existing task. Converting from a private page warns "This task will be visible to everyone in <workspace>." and the task's source shows "From a private page" to anyone but the page's creator. |
| FR-27 | Action items and tasks stay in step. | 2 | Given a converted action item, then ticking the to-do sets the task Done and unticking sets it Todo (when it was Done) within 5 seconds of the page's derive; setting the task Done or Canceled ticks the to-do and reopening unticks it, for every open copy of the page; neither side loops (a change that matches the other side's state does nothing). |
| FR-28 | Tasks from messages and comments. | 2 | Given a message or comment the member can read, when they choose **Create task**, then the form opens prefilled (title: first 200 characters of its text without Markdown; decision: the discussion's only decision, if exactly one); the created task has `sourceKind` MESSAGE or COMMENT with the id and quote (up to 300); a task from a private conversation shows "From a direct message" or "From a private channel" to non-participants. |
| FR-29 | Create a project. | 3 | Given a member, when they create a project with a name (1 to 80), then it exists with icon (one emoji or none), description (Markdown up to 10,000), lead (member or none), status (default Planned), target date (optional) and up to 10 decisions of the workspace; a PROJECT_CREATED activity event is written; at most 200 projects per workspace. |
| FR-30 | Projects page. | 3 | Given the Projects page, then it lists the workspace's projects with icon, name, status, lead, target date, progress (Done over not Canceled tasks), overdue count and decisions, filtered by status and lead, sorted by status then target date. |
| FR-31 | Project page. | 3 | Given a project, then its page shows the header, Overview (description, decisions served with their delivery chips, progress by status) and Tasks (list or board with F2's filters). |
| FR-32 | Project changes. | 3 | Given a member, then they edit a project's fields; a status change writes PROJECT_UPDATED (summary: from and to status); setting Completed with open tasks asks the F8.3 question and applies the choice in the same action; `startedAt` is set on first Active, `completedAt` on Completed and cleared when it leaves Completed. |
| FR-33 | Delete a project. | 3 | Given the project's creator or a manager, when they delete it after confirming, then its tasks remain with no project (history per task) and the project is removed. |
| FR-34 | Default decision in a project. | 2, 3 | Given a task created in a project that serves exactly one decision, then the decision field is prefilled with it (the member can change it). |
| FR-35 | Board view. | 3 | Given a board grouped by status, assignee or priority, then columns follow F9.1, cards F9.2, and moving a card (drag, keyboard pick-up, or **Move to…**) sets the grouped field and, under manual sort, its position between its new neighbours; the move is one request and shows immediately, reverting with a message if refused. |
| FR-36 | Board keyboard and announcements. | 3 | Given a focused card, then Space picks up, arrows move across columns and positions, Space drops, Esc cancels, and each step is announced in a polite live region; the same moves are available from the card menu. |
| FR-37 | Ordering. | 3 | Given manual sort, then each task's position is a fractional key within the workspace, so a move changes only the moved task; concurrent moves by two members never lose a task and end in the same order for both within 5 seconds. |
| FR-38 | Turn on cycles. | 4 | Given a manager, when they turn on cycles with a length (1 to 4 weeks), start day, time zone and roll-over setting, then the current cycle (starting at 00:00 on the most recent start day in that zone) and the next two exist, numbered from 1 (or after the last existing cycle); changing the length or start day applies from the next cycle not yet started (upcoming cycles are rebuilt and their tasks kept in order of start). |
| FR-39 | Cycles run themselves. | 4 | Given cycles on, then the work sweep keeps the current cycle and two upcoming ones in existence, completes a cycle at its end time, and starts the next; a CYCLE_STARTED and a CYCLE_COMPLETED activity event are written by "Commons"; a missed sweep catches up in order. |
| FR-40 | Plan into a cycle. | 4 | Given a task, then it can be set to the current or an upcoming cycle (not a completed one); a task added to a cycle after it started counts as "added" in the report. |
| FR-41 | Roll-over. | 4 | Given a cycle completing with roll-over on, then its open tasks move to the next cycle (history "Carried over from cycle 6"), and the report records them as carried over; with roll-over off they keep the completed cycle. |
| FR-42 | Snapshots. | 4 | Given an active cycle, then once a day (after 00:00 in the cycle time zone) a snapshot records scope (tasks in the cycle, not Canceled), started, done and decisions delivered so far; a final snapshot is taken at completion. |
| FR-43 | Cycle report: tasks. | 4 | Given a cycle, then the report shows scope at start (tasks in the cycle at its start), added, completed (Done during the cycle while in it), canceled, carried over, completion percentage, a burn-up chart from snapshots with a table alternative, and per-person assigned and completed; a completed cycle's report is frozen and does not change when tasks later move. |
| FR-44 | Cycle report: decision throughput. | 4 | Given a cycle, then the report shows decisions served (distinct decisions of tasks in the cycle), advanced (distinct decisions with a task completed in the cycle), delivered (`deliveredAt` within the cycle's dates), decided (`decidedAt` within the dates), median days from decided to delivered for decisions delivered in the cycle (or "Not enough data"), and the share of completed tasks with a decision, with the list of delivered decisions and their lead times. |
| FR-45 | Cycles overview. | 4 | Given the overview, then it shows the current cycle with days left and progress, upcoming cycles with planned scope, completed cycles newest first with completed tasks and decisions delivered, and a trend chart of the last six completed cycles (decisions delivered, tasks completed) with a table alternative. |
| FR-46 | Turn off cycles. | 4 | Given a manager turning cycles off, then upcoming cycles are deleted (their tasks lose the cycle), the current cycle completes now with its report, and past reports stay readable. |
| FR-47 | GitHub not configured. | 5 | Given the server has no GitHub App configuration, then GitHub settings show the F12.1 message, Connect is absent, the webhook route answers 503 without reading the body, manual links work (FR-53), and no H5 feature errors. |
| FR-48 | Connect GitHub. | 5 | Given a manager, when they complete the GitHub install flow, then Commons checks the signed `state` (workspace, user, expiry 10 minutes), exchanges the returned code for the installer's GitHub token, confirms the installation is among the installations that token can access, drops the token, and stores the connection with the installation's account and repositories; a GITHUB_CONNECTED activity event is written. Any failed check shows "We couldn't confirm that installation. Try again from Commons." and stores nothing. |
| FR-49 | Disconnect and uninstall. | 5 | Given a manager disconnecting, or GitHub reporting the installation deleted or suspended, then the connection is removed or marked suspended, existing links stay as history with their last state, no new events are processed for it, and a GITHUB_DISCONNECTED activity event is written (for manager disconnects). Repository additions and removals on GitHub update the repository list. |
| FR-50 | Verified webhooks. | 5 | Given a POST to the webhook route, then it is processed only if `X-Hub-Signature-256` is a valid HMAC-SHA256 of the raw body with the webhook secret (constant-time comparison), the body is at most 5 MB, and its `X-GitHub-Delivery` id has not been processed; otherwise it answers 401 (bad signature), 413 (too large) or 200 with `{ duplicate: true }`, storing nothing else; unknown events answer 204. |
| FR-51 | Link detection. | 5 | Given a pull request (opened, edited, reopened, synchronize, ready_for_review, converted_to_draft, closed), push or issue (opened, edited, closed, reopened) event from a connected installation, then task keys (`\b<PREFIX>-\d{1,6}\b`, prefixes and aliases of the workspaces connected to that installation, case-insensitive) in the PR title, head branch and body, commit messages, or issue title and body link to those tasks; Commons decision URLs (`/workspace/<id>/decisions/<id>` on the app's origin) in PR or issue bodies link to those decisions; closing keywords before a key mark the link closing; at most 20 links per item. |
| FR-52 | Link state sync. | 5 | Given later events for a linked item, then its title, state (pull request: OPEN, DRAFT, MERGED, CLOSED, plus "In review" shown when review is requested; issue: OPEN, CLOSED), branch, merged time and closing flag update; keys removed from a pull request or issue remove its webhook links (manual links stay); each change emits a live notice for the tasks and decisions concerned and a history line on each task; PR opened, ready for review, merged and closed without merge write work events per linked task. |
| FR-53 | Manual links. | 5 | Given a member and a URL of the form `https://github.com/<owner>/<repo>/pull/<n>`, `/issues/<n>` or `/commit/<sha>` (7 to 40 hex), then a link is added to the task or decision (at most 50 per item, no duplicates); when the App is configured and can read the repository, its title and state are fetched; otherwise it shows "<owner>/<repo>#<n>" or the short SHA with state Unknown; members can remove manual links; **Refresh** re-reads a link through the App. |
| FR-54 | GitHub authors. | 5 | Given a webhook's pull request, issue or commit author with a GitHub user id that matches a member's H1 GitHub identity (`OAuthAccount` provider GITHUB), then the link shows that member's avatar and name; otherwise the GitHub login. |
| FR-55 | Branch names. | 5 | Given a task, then **Copy branch name** copies `<prefix>-<number>-<slug>` in lower case (slug: title words, ASCII, hyphens, up to 40 characters), which links when used as a pull request branch. |
| FR-56 | Why panel. | 5 | Given a task, then the Why panel shows F3.2 with the decision's current data, live; for a task without a decision it shows the prompt and a **Choose decision** button. |
| FR-57 | Why lookup. | 5 | Given a member and input that is a GitHub pull request, issue or commit URL or a 7 to 40 character SHA, then the lookup returns every link in workspaces they belong to that matches (URL, or repository and number, or SHA prefix of at least 7 against stored commits and merge commits), with their tasks and decision chains; never anything from other workspaces. |
| FR-58 | Commit lookup through GitHub. | 5 | Given a commit URL (or a SHA with a repository chosen) in a repository of a connection of one of the member's workspaces, and no stored match, then Commons asks GitHub for the pull requests containing the commit and answers with those that are linked; results are cached for 10 minutes; without the App this step is skipped. |
| FR-59 | Pull request comments. | 5 | Given a connection with comments on and a pull request newly linked to at least one task with a decision or to a decision, then the App posts one comment (F14.4 text: keys, task titles, decision numbers, questions and statuses, Commons links) and edits that same comment when links or statuses change (at most once a minute per pull request); it never includes rationale, outcome text, quotes, names of people, private source names or anything from a task without a decision beyond its key and title; turning comments off stops new comments and edits. |
| FR-60 | Code on the decision. | 5 | Given a decision record, then its Delivery section lists pull requests and commits linked to its tasks or to it, and **Add link** attaches one directly to the decision. |
| FR-61 | Automations page. | 6 | Given a member, then they see the workspace's rules with name, summary, state, last run and 30-day run count, and each rule's log; managers create, edit, reorder, turn on and off and delete rules; at most 25 rules per workspace; AUTOMATION_CREATED is written when a rule is created. |
| FR-62 | Rule definition. | 6 | Given a rule, then it has a name (1 to 80), one trigger, 0 to 5 conditions (all must match) and 1 to 5 actions (in order), each from the lists in FR-63 to FR-65 with values validated against the workspace (members, projects, channels, decision types exist); the builder shows a plain-language summary; invalid rules cannot be saved. |
| FR-63 | Triggers. | 6 | Given the trigger list, then it is: task created; task status changed (optional from and to); task assigned; task overdue (once per task per due date, from the sweep); decision finalized; decision delivered; decision superseded; pull request opened; pull request ready for review; pull request merged; pull request closed without merging; cycle ended. Task and pull request triggers have tasks as their subjects (a pull request trigger runs once per linked task); decision triggers have the decision; cycle ended has the cycle. |
| FR-64 | Conditions. | 6 | Given the condition list, then it is: project is / is not / is empty; priority is / is not; assignee is / is empty; status is / is not; task has a decision / has no decision; decision type is; pull request closes the task; repository is; created by a rule / by a person. Conditions that do not apply to the trigger cannot be chosen. |
| FR-65 | Actions. | 6 | Given the action list, then it is: set status; set priority; assign to (a member, the decision's owner, the pull request's author when matched to a member, or no one); move to project; add to the current or next cycle; create tasks from the decision's follow-ups (decision triggers; all candidates, unassigned, idempotent); notify (assignee, decision owner, project lead, or a member) with a message of up to 200 characters with `{task}`, `{decision}` and `{pr}` placeholders (AUTOMATION_NOTIFY); post in a public channel (H3) as "Commons automation" with the same placeholders; add a comment to the task. |
| FR-66 | Execution. | 6 | Given a work event, then every enabled rule with that trigger, in rule order, evaluates its conditions against the current state and runs its actions in order, each run in its own transaction, within 10 seconds of the change normally and within 15 minutes at worst (sweep); a rule runs at most once per event (a repeated processing finds the run and skips); an action that would change nothing is skipped ("Already Done"). |
| FR-67 | Safety limits. | 6 | Given rules, then changes made by a run carry depth (event depth + 1) and events at depth 3 are recorded but trigger nothing; a workspace runs at most 300 actions per rolling hour, after which runs are Skipped ("Hourly limit reached") and managers get one AUTOMATION_NOTIFY; a rule failing 5 runs in a row is turned off with an AUTOMATION_DISABLED activity event and managers are notified; actions referring to something gone (a member who left, an archived channel, a deleted project) fail with a reason. |
| FR-68 | Run log. | 6 | Given a rule, then its log lists its last 100 runs from the last 30 days with time, trigger event, subject (task key or decision number), outcome and reason; runs older than 30 days are deleted by the sweep. |
| FR-69 | Templates. | 6 | Given the template gallery, then the six F15.4 templates create editable rules (off until saved and turned on); connecting GitHub offers to turn on the two pull request templates in one step. |
| FR-70 | Attribution. | 6 | Given a change made by a rule, then history, activity and notifications show "Commons automation · <rule name>" as the actor, and the change's notices carry no `by`, so every tab announces it. |
| FR-71 | Decision numbers. | 7 | Given the migration, then every existing decision has a number unique in its workspace, in creation order (ties by id), and the workspace's counter is the highest; new decisions take the next number in their creation transaction; the record shows "Decision <n>"; Cmd-K finds a decision by "decision 7" or "D7". |
| FR-72 | Download as ADR. | 7 | Given a member and a decision, then **Download as ADR** returns `NNNN-<slug>.md` (4-digit zero-padded number; slug from the question, ASCII, up to 60 characters) with the content rules of FR-74. |
| FR-73 | Export ADRs. | 7 | Given a member and filters (types, statuses, names on or off), then **Download zip** returns `adr/NNNN-<slug>.md` for each matching non-deleted decision and `adr/README.md` (a table of number, title, status, date, linking each file), streamed, for up to 2,000 decisions. |
| FR-74 | ADR content. | 7 | Given a decision, then its ADR has YAML front matter (`number`, `title`, `status`: Proposed, Accepted, or "Superseded by NNNN", `date`: decided date or created date, `type`, `deciders` when names are on, `commons`: the record URL) and sections in order: Status, Context, Decision, Consequences, Alternatives considered (text and the options matrix as a Markdown table with the chosen option marked), Confidence and reversibility, Assumptions (with their state), Dissent (count, and bodies with names only when names are on), Delivery (tasks with keys and status, pull requests), Links (source, supersedes, superseded by, depends on, conflicts with, relates to, as relative ADR links when exported together). Context and Consequences map per type: ADR context and consequences; GENERAL source title and rationale; RFC summary and motivation, proposal as Decision detail, drawbacks as Consequences; PRODUCT problem and bet, success metric as Consequences; POLICY scope and rule, exceptions as Consequences; INCIDENT impact and cause, fix and prevention as Consequences. Empty sections are omitted. Private sources appear as the generic title (H2 to H4 rules). Text is escaped so it cannot break the front matter. |
| FR-75 | Publish ADRs to GitHub. | 7 | Given a manager, a connection whose repository grants the App write access to contents and pull requests, a repository and a folder (relative path, no `..`, default `docs/adr`), when they publish, then Commons writes the export (names off by default) as one commit on branch `commons/adrs` (created from the default branch, or updated when it exists) and opens a pull request "Update architecture decision records from Commons" (or reuses the open one), returning its URL; files outside the folder are never touched; a run publishes at most 2,000 files and at most once a minute per workspace. Without write access the button explains which permission the App needs. |
| FR-76 | Activity events. | 1 to 7 | Given task created, completed (Done) or deleted, project created or status changed, cycle started or completed, decision delivered, GitHub connected or disconnected, and a rule created or turned off by failures, then one activity event is written in the same transaction (summaries carry titles, keys and numbers, never descriptions) and shows in the activity feed with a sentence; nothing per field edit. |
| FR-77 | Notifications. | 1, 2, 6 | Given TASK_ASSIGNED, TASK_MENTION, TASK_COMMENT, TASK_DUE, DECISION_DELIVERED and AUTOMATION_NOTIFY, then each respects notification kinds and workspace levels (the first four and DECISION_DELIVERED count as "involves me"), links to its task or decision, and is never sent to someone who is not a member of the workspace. |
| FR-78 | Live updates. | 9 | Given any screen in F1 to F16 open in two tabs or by two people, when a change in this FRD happens in one, or arrives from a webhook, a rule or the sweep, then the other updates within 5 seconds without a refresh, keeping drafts, focus, scroll and an open menu. |
| FR-79 | Losing workspace access. | 9 | Given a member removed from or leaving a workspace, then they stop receiving its notices (existing revocation), they are unassigned from its open tasks (history "Unassigned: left the workspace") and removed as project lead, rules they created keep running, their comments stay, and closed tasks keep showing them as assignee. |
| FR-80 | Export and erasure. | 9 | Given an account export, then it includes tasks they created or are assigned (key, title, description, status, dates, decision number), their task comments, projects they lead or created and rules they created; given erasure, then their tasks, comments, projects and rules stay with "Former member" as creator or author, they are removed as assignee and lead, history actor labels become "Former member", mentions in descriptions and comments read "@Former member", and GitHub links keep the GitHub login but lose the member match. |
| FR-81 | Landing pages and changelog. | 9 | Given the release, then the Features page describes the H5 features, the Roadmap shows H5 as shipped and H6 next, and the Changelog has an entry. |

## Non-functional requirements

| ID | Requirement | Measure |
| --- | --- | --- |
| NFR-1 | Additive data change. | One migration (`20270102_work`) that only adds tables, columns, enum values and CHECKs, plus one backfill (decision numbers and the workspace counter); existing data reads unchanged. Tested on a copy of the seed. |
| NFR-2 | Webhook security. | The webhook route verifies the signature on the raw body before parsing (constant-time), refuses bodies over 5 MB, de-duplicates by delivery id, answers within 10 seconds (target under 1 second p95), and without `GITHUB_WEBHOOK_SECRET` answers 503 without reading the body. Tests cover valid, invalid, missing, replayed and oversized deliveries. |
| NFR-3 | Minimal GitHub data and no stored tokens. | Commons stores only the fields in the PRD's constraint; bodies and diffs are never written (a test asserts a delivery's body text never reaches the database); installation tokens are created per use and never stored or logged; the installer's user token is used once during connection and dropped; the App's private key lives only in an environment variable. |
| NFR-4 | Fast enough. | `task.list` (50 rows, 3 filters) and `task.board` with 500 tasks under 300 ms p95; `delivery.forDecision` under 150 ms; `cycle.report` under 300 ms for a cycle of 300 tasks; webhook handling under 1 s p95; decision list delivery chips add at most one grouped query (seeded, in CI). |
| NFR-5 | Accessible. | New screens pass WCAG 2.2 AA in light and dark (automated check, 0 violations). Boards have the keyboard pick-up pattern with polite announcements and a Move to… menu (WCAG 2.5.7 dragging alternative); charts have a table alternative and text summaries; status and priority never by colour or icon alone; targets at least 24 by 24 px; menus are listboxes. |
| NFR-6 | Responsive. | Every new screen works at 390, 820 and 1440 px without horizontal page scroll (boards scroll inside their own region); on phones the board shows one column with a switcher, the task form is a full-screen sheet and the task rail sits above the description. |
| NFR-7 | Permissions on the server. | Every query and mutation checks workspace membership and the action's role on the server; webhook and sweep routes check their secrets; hidden buttons are never the only guard (tested per role). |
| NFR-8 | $0 and dependencies. | Only free plans (PRD table); one new dependency, `fflate` (MIT); GitHub calls through `fetch` and `node:crypto`; no queue service. |
| NFR-9 | Rate limits. | Shared limiter budgets per member per minute: task create 60, task update 240, task move 240, bulk update 20, task delete 30, comment 60, follow-up create 20, convert action items 20, project create 20, project update 60, cycle settings 10, GitHub connect 10, link add/remove 60, link refresh 20, why lookup 60, rule changes 30, ADR download 30, ADR zip 5, ADR publish 2. |
| NFR-10 | Bounded automations. | Depth limit 3, 300 actions per workspace per hour, 25 rules, 5 conditions and 5 actions per rule, auto-off after 5 consecutive failures, run rows and events pruned after 30 days; a test drives two mutually triggering rules and asserts termination. |
| NFR-11 | Idempotent background work. | Webhook deliveries (delivery id), work events (claimed with `FOR UPDATE SKIP LOCKED`, runs unique per rule and event), cycle transitions (state checked under a lock), due notifications (dedupe keys) and follow-up creation (idempotency key) each have one effect however often they run; tests repeat each. |
| NFR-12 | Works without GitHub. | With none of the GitHub App variables set (the CI default), every H5 test except the GitHub client unit tests passes, and the UI never shows a GitHub error; with them set but GitHub unreachable, task and decision pages still load (links show their last state) and manual links still save. |
| NFR-13 | Trusted callers only. | The work sweep route requires `DIGEST_RUN_SECRET`; the GitHub setup route requires a signed, unexpired state bound to the signed-in user; server edits to H4 page content (to-do ticks) go through `editPageDoc`. |
| NFR-14 | Private stays private. | A task from a private page or private conversation shows its source only as a generic title ("From a private page", "From a direct message") to anyone who cannot read the source; its quote is visible to the workspace by design, and the form warns before creating it (as H2 to H4 do for decisions); pull request comments and published ADRs never include private source names; live notices carry ids only. |

## Permissions

| Action | Member | Manager | Notes |
| --- | --- | --- | --- |
| Read tasks, projects, cycles, reports, links, rules and logs | Yes | Yes | |
| Create and edit tasks, comment, move on boards | Yes | Yes | |
| Delete a task | Own (creator) | Any | |
| Edit or delete a comment | Own | Own; delete any | |
| Create tasks from follow-ups, add tasks to a decision | Yes | Yes | |
| Move a superseded decision's tasks to its replacement | Decision owner | Yes | |
| Convert an action item | Readers of the page | Readers of the page | Managers have no bypass for private pages (H4) |
| Create and edit projects | Yes | Yes | |
| Delete a project | Own (creator) | Any | |
| Change the task prefix, turn cycles on or off, cycle settings | No | Yes | |
| Connect or disconnect GitHub, comment setting | No | Yes | |
| Add, remove and refresh GitHub links on tasks and decisions | Yes | Yes | Webhook links cannot be removed by hand; remove the key on GitHub |
| Why is this here? lookup | Yes (own workspaces) | Yes (own workspaces) | |
| Create, edit, reorder, turn on or off and delete rules | No | Yes | |
| Download an ADR, export the zip | Yes | Yes | |
| Publish ADRs to GitHub | No | Yes | |

## States and copy

Statuses: "Backlog" · "Todo" · "In progress" · "In review" · "Done" · "Canceled". Priorities: "No priority" · "Urgent" · "High" · "Medium" · "Low". Project statuses: "Planned" · "Active" · "Paused" · "Completed" · "Canceled".

Chips: "No tasks" · "2/5 tasks" · "Delivered" · "Decision replaced" · "No decision" · "Action item" · "Carried over".

Link states: "Open" · "Draft" · "In review" · "Merged" · "Closed" · "Unknown".

Actors: "Commons automation · <rule name>" · "GitHub" · "Commons" (sweep: cycles, due dates).

Empty states:
- Tasks page, none: "No tasks yet. Press C to create one, or turn a decision's follow-ups into tasks."
- My tasks, none: "Nothing assigned to you. Enjoy it."
- Delivery, none: "No tasks serve this decision yet." with **Create tasks from follow-ups** (when there are candidates) and **Add task**.
- Projects, none: "No projects yet. A project groups tasks toward one or more decisions."
- Cycles off: "Cycles are off. A manager can turn them on in workspace settings."
- Report, not enough data: "Not enough data yet. Check back after a few days of the cycle."
- Automations, none: "No rules yet. Start from a template."
- Rule log, none: "This rule hasn't run yet."
- Why lookup, no match: "Commons has no record of this yet. Put a task key like COM-42 in the pull request title or branch, or add the link to a task."
- GitHub not set up: "GitHub isn't set up on this server yet. You can still paste GitHub links into tasks and decisions."

Errors and notices:
- Prefix taken: "Another workspace connected to this GitHub account uses COM. Choose another prefix."
- Connection failed: "We couldn't confirm that installation. Try again from Commons."
- Superseded pick: "This decision was replaced by "<question>". Link the new decision instead?"
- Private source: "This task will be visible to everyone in <workspace>."
- Complete project: "4 tasks are still open. Cancel them, leave them open, or move them to another project?"
- Rule off: "This rule was turned off after 5 failed runs. Last error: <reason>."
- Hourly limit: "Automations paused for this hour: 300 actions ran. They resume on their own."
- Publish permission: "The Commons GitHub App needs Contents and Pull requests write access to <repo>. Change it in Manage on GitHub."
- Not found key: "Task COM-99 not found. It may have been deleted."

## Out of scope

- Teams inside a workspace, labels, sub-tasks, relations, triage, roadmaps and timelines, milestones, time tracking, SLAs, customer requests; GitLab, Jira and Linear; creating or editing GitHub issues; outgoing webhooks; AI planning (H6). Several are on the TDD's January list.

## Traceability

| PRD goal | FRs and NFRs |
| --- | --- |
| 1. Tasks | FR-1 to FR-17, NFR-4, NFR-5, NFR-6, NFR-7 |
| 2. Tasks from follow-ups | FR-18 to FR-20, FR-26 to FR-28, FR-34, NFR-11, NFR-14 |
| 3. Decisions show delivery | FR-21 to FR-25, FR-60 |
| 4. Projects and boards | FR-29 to FR-37 |
| 5. Cycles | FR-38 to FR-46 |
| 6. GitHub and Why is this here? | FR-47 to FR-60, NFR-2, NFR-3, NFR-12 |
| 7. Automations | FR-61 to FR-70, NFR-10, NFR-11 |
| 8. ADR export | FR-71 to FR-75 |
| 9. Live, accessible, searchable, private | FR-76 to FR-81, NFR-1, NFR-5 to NFR-9, NFR-13, NFR-14 |
