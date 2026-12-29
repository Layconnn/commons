# PRD: Signature depth (Horizon 2)

Status: approved for build 2026-12-29 (proposals accepted under the author's delegation) · Horizon 2 · Issue #325. FRD and TDD in this folder.

This is the first project written under the per-horizon process agreed on 2026-12-15: one PRD, one FRD and one TDD for the whole horizon, so H2 to H7 can ship in December (see "December 2026 plan" in `ROADMAP-commons.md`). Each feature still ships as its own issue and pull request into `dev`.

## Problem

Commons already keeps a decision record that no chat tool does: a question, an outcome, a rationale, alternatives and follow-up, linked to the discussion it came from, with reviews, revisions and supersession. But the record is still thin in exactly the places where teams lose their reasoning:

- **Decisions start in a reply, not in a form.** The moment a team agrees is usually one comment deep in a thread. Today a decision can only be created from a whole discussion, so the sentence that settled it is not linked and people retype it.
- **Questions get lost.** A "who owns the onboarding emails?" comment scrolls away like any other reply. Nothing shows that it is still unanswered.
- **The record only shows who agreed.** Reviews record approvals and objections before a decision is final, but "I disagree, and I'll commit anyway" has nowhere to go, and nor does disagreement raised after the fact. A record that only holds consensus hides the risk the team knowingly took.
- **Every decision looks the same.** An architecture choice, a product bet, a policy and an incident follow-up need different fields. Free text in "alternatives" cannot compare options against criteria.
- **Decisions rot silently.** Nothing records how sure the team was, how hard the decision is to undo, which assumptions it rests on, or when to check them. Months later nobody asks whether it worked.
- **Decisions are islands.** Supersession links one decision to the next in a line, but real decisions depend on, and conflict with, others. There is no view of a workspace's decisions over time and no signal of which ones need attention.
- **Finding the same slice twice is work.** "Open proposals in Platform" has to be filtered by hand every time.

The H2 gate says it plainly: teams return to old decisions and use revisits, and at least one decision is superseded through Commons. None of that happens if the record is not worth returning to.

## Goals and non-goals

Goals:

1. Any **discussion, comment or selected text** can become a decision proposal that links back to the exact source.
2. A comment can be marked as an **open question** that stays visible (Home, the discussion, decision health) until it is answered or turned into a decision.
3. **Dissent is part of the record**: a reviewer can "disagree and commit" with a reason, and any member can add a dissent note to a finalized decision; both show on the decision.
4. A decision has a **type** (ADR, RFC, product, policy, incident, or general) that sets its template fields, and an optional **options matrix** that compares alternatives against weighted criteria.
5. A decision records **confidence** and **reversibility**, an **owner**, its **assumptions** and a **revisit date**; Commons reminds the owner when the date comes, and the owner records whether the assumptions still hold.
6. A finalized decision can get an **outcome review**: did it work, what did we learn, and what happens next (keep, revisit, supersede).
7. Decisions can **link** to each other (depends on, conflicts with, relates to; "replaces" stays the existing supersession) and the workspace has a navigable **decision graph**.
8. Each workspace has a **decision timeline** filterable by type, owner and status, and a **decision health** view: overdue revisits, unreviewed proposals, failed assumptions, unanswered questions, decisions without an outcome review.
9. Anyone can save a filter as a named **saved view** that appears in their sidebar.
10. Every new screen and change **updates live** without a refresh, works on phone, tablet and desktop in light and dark, and is in search, the activity feed, notifications and the daily digest where it belongs.

Non-goals:

- No AI in H2 (drafting a decision, contradiction checks: H6).
- No custom templates or custom fields defined by a workspace; the six types are built in (later, if teams ask).
- No per-resource permissions, private decisions or guests (H7). H2 uses today's workspace roles and permission matrix.
- No tasks: follow-up stays text until H5 turns it into tasks.
- No polls (H3), pages or embeds (H4).

## Users and jobs

- **A member in a thread** wants to turn the comment that settled the argument into a proposal in two clicks, without retyping it.
- **A member with a question** wants it to stay visible until someone answers.
- **A reviewer who disagrees** wants to let the decision go ahead while making their objection part of the record.
- **A decision author** wants a template that asks the right questions for an architecture choice or an incident, and a matrix that shows why the winning option won.
- **A decision owner** wants to be reminded when it is time to recheck the assumptions, and to record whether the decision worked.
- **A lead or manager** wants to see what needs attention (overdue revisits, unreviewed proposals, failed assumptions) and how decisions connect.
- **Anyone** wants to come back to the same filtered list without rebuilding it.
- **The author, operating Commons**, wants it to stay at $0 and testable in CI, built on the existing event log, search, live updates and notifications.

## Scope

The twelve features, each a row in the FRD:

| # | Feature | What ships |
| --- | --- | --- |
| 1 | Promote to decision | "Promote to decision" on a discussion, on any comment, and on selected text inside a comment. Opens the new-decision form prefilled (question from the selection or comment, source quoted). The decision keeps a link to the source comment and the quoted text; the source shows "Promoted to a decision" with a link. |
| 2 | Open questions | Mark a comment as a question (author or manager), and mark it answered by choosing the answering reply, or promote it to a decision. Unanswered questions show on the discussion, in Home's pulse and "Needs you" for the asker's mentions, and in decision health. |
| 3 | Recorded dissent | A new review response, "Disagree and commit", with a required reason; it counts as an approval for the review rule. After a decision is final, any member can add a dissent note (one per person, editable, with history). The decision shows "Agreed" and "Disagreed and committed" lists. |
| 4 | Decision types and templates | Types: General (today's fields), ADR (context, decision, consequences), RFC (summary, motivation, proposal, drawbacks), Product (problem, bet, success metric), Policy (scope, rule, exceptions), Incident (impact, cause, fix, prevention). The form shows the type's fields; existing decisions are General. Filterable everywhere decisions are listed. |
| 5 | Options matrix | An optional table of options against weighted criteria (weights 1 to 5, scores 1 to 5), totals computed, the chosen option marked. Kept with the decision and in its revisions. |
| 6 | Confidence and reversibility | Confidence (low, medium, high) and reversibility (easy to undo, costly, one-way door) on each decision, shown as badges and filterable. |
| 7 | Revisit dates and assumptions | An owner (defaults to the creator), a list of assumptions, and a revisit date. On the date the owner gets a notification, "Needs you" shows "Revisit", and the digest includes it. The owner marks each assumption as holding or failed and sets the next date or chooses to supersede. |
| 8 | Outcome review | On a finalized decision: worked, partly, did not work, too early; what we learned; next step (keep, revisit, supersede). The owner is prompted after a set time (default 90 days, chosen per decision). |
| 9 | Decision graph | Links between decisions: depends on, conflicts with, relates to (plus the existing replaces). Added from a decision page with search. A workspace graph page shows decisions as nodes coloured by status, edges by link type; click to open; a list view of the same links for keyboards and screen readers. |
| 10 | Decision timeline | A workspace page of decisions by month (decided date, or created for proposals), filterable by type, owner, status, confidence; events on the line for finalized, superseded and reviewed. |
| 11 | Decision health | A workspace page and Home card counting overdue revisits, proposals waiting on review for over 7 days, failed assumptions, unanswered questions, and finalized decisions past their outcome-review date; each count opens the filtered list. |
| 12 | Saved views | Save the current filters on the decisions list, timeline or discussions as a named view; views appear in the sidebar under the workspace, can be renamed, reordered and deleted. Personal only in H2. |

Across all twelve:

- **Event log and search:** each new action is an activity event (promote, question asked and answered, dissent, link added, revisit done, outcome reviewed) and shows in the activity feed; new decision fields are searchable.
- **Notifications and digest:** revisit due, outcome review due, question answered, dissent added on your decision; the daily digest gains "Revisits due" and "Open questions".
- **Live updates:** every page above updates in all open tabs without a refresh.
- **Revisions:** type, template fields, matrix, confidence, reversibility, assumptions and dates are part of decision revisions (the existing history shows them).
- **Export and erasure:** account export includes dissent notes, questions and saved views; account closing anonymizes them like other content.
- **Landing pages** (Features, Changelog at release), **canvas Built boards** for the new screens (desktop, tablet, phone × light and dark), and tests.

Deferred:

- Workspace-defined templates and fields; shared (workspace-wide) saved views; decision graph clustering and filtering beyond type and status; email reminders beyond the digest. Each can follow if teams ask.

## Success measures

- A comment can be promoted to a decision whose page links to that comment and quotes the selected text, checked by a browser test.
- A question stays listed in the discussion, Home and decision health until answered, checked by tests.
- "Disagree and commit" counts towards the review rule and shows on the finalized decision, checked by a test.
- Each of the six types shows its fields and keeps them through edits, revisions and search, checked by tests.
- An options matrix computes weighted totals correctly, checked by unit tests.
- A decision whose revisit date has passed notifies its owner once, appears in "Needs you" and the digest, and clears when the revisit is recorded, checked by real-database tests.
- Linking two decisions shows the link on both and in the graph; a decision cannot depend on itself or form a "depends on" cycle, checked by tests.
- Timeline and health counts match the underlying data, checked by real-database tests.
- A saved view reopens the same filtered list, checked by a browser test.
- Every new screen updates live in a second tab, checked by browser tests.
- New screens pass WCAG 2.2 AA in light and dark (the existing accessibility check), including a non-graphical alternative to the graph.
- Running cost stays $0.

## Constraints

- **Budget:** $0. No new services. The graph is drawn in the browser with a free, open-source library or plain SVG (the TDD chooses). Reminders run on the existing scheduler (GitHub Actions schedule calling a secret-protected route, like the daily digest).
- **Data:** additive migrations only; existing decisions become type General with no matrix, confidence or dates, and nothing about them changes until someone edits them. Production migrations go through `migrate-production.yml` with the author's approval.
- **Record integrity:** decision revisions stay immutable; dissent notes and outcome reviews keep their own history; links and questions are recorded in the event log.
- **Permissions:** today's matrix. Promote, ask and dissent: any member. Mark answered: the asker, the author of the answering reply's discussion, or a manager. Links, owner, revisit and outcome: the decision's author, owner or a manager.
- **Performance:** timeline, graph and health load within the existing page budgets for a workspace of 1,000 decisions (indexes in the TDD; the graph shows the most recent 300 nodes with a "show all").
- **Accessibility:** WCAG 2.2 AA; the graph has a list alternative, the matrix is a real table, badges are not colour only.
- **Process:** one issue and pull request per FRD row into `dev`, merged when all checks pass; live updates tested in each PR.

## Risks and open questions

- **Schedule.** Twelve features in four days (16 to 19 December) is about 10 to 12 pull requests. The FRD keeps each feature to a solid core; anything that does not fit goes to a January list in the TDD rather than slipping the horizon.
- **Template fields vs today's fields (proposed).** Store type-specific fields as structured data on the decision, keep question and outcome as the shared core every type has, and map General to today's rationale, alternatives and follow-up. Search indexes the template fields too.
- **Disagree and commit counts as approval (proposed).** Otherwise a dissenting reviewer blocks the rule they agreed to commit to. The reason is required and shown on the decision.
- **Dissent after finalization (proposed).** Any member can add one note per decision; it does not reopen or change the decision, and it notifies the owner.
- **Owner (proposed).** Every decision gets an owner, defaulting to its creator (existing decisions: their creator, or no owner when the creator is gone, which health lists as "No owner").
- **Revisit notifications (proposed).** In-app notification plus "Needs you" plus the digest; no extra email, so the Resend free limit is not at risk.
- **Graph size and layout.** A force layout can get unreadable; the TDD picks a layout and a limit, and the list view is always there.
- **Promote from selected text.** Selection inside rendered Markdown has to map back to the stored text; the FRD stores the quoted text itself, so no mapping is needed.
- **Saved views shared with the workspace.** Proposed personal only for H2; shared views are a small follow-up if the test team wants them.
