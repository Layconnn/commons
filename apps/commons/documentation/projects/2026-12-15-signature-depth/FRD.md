# FRD: Signature depth (Horizon 2)

Status: approved for build 2026-12-29 (proposals accepted under the author's delegation). Next: TDD, then the build.

## Summary

The [PRD](./PRD.md) gives Commons' decision record the depth that makes teams come back to it. This FRD fixes the twelve features testably:

- **Decisions start where agreement happens:** promote a discussion, a comment or selected text to a proposal that links back to it.
- **Questions stay visible** until they are answered or become decisions.
- **Dissent is on the record:** "Disagree and commit" in reviews, and dissent notes after finalization.
- **Each decision has a shape:** a type with its own template fields, an optional options matrix, confidence, reversibility and an owner.
- **Decisions are checked, not forgotten:** assumptions, a revisit date with reminders, and an outcome review.
- **Decisions connect:** links (depends on, conflicts with, relates to; replaces stays supersession), a graph, a timeline and a health view.
- **Saved views** keep the slices people return to.

The six proposals in the PRD's Risks are decided as proposed: template fields are structured data per type; "Disagree and commit" counts as an approval; one dissent note per member after finalization; every decision has an owner, defaulting to its creator; reminders are in-app, "Needs you" and the digest, with no extra email; saved views are personal.

Words used here:
- **Manager:** a workspace OWNER or ADMIN (today's matrix).
- **Steward:** for one decision, its creator, its owner, or a manager.
- **Proposal, finalized, superseded:** the existing statuses PROPOSED, DECIDED and SUPERSEDED.
- **Due:** a date that is today or earlier in the owner's time zone (the digest's time zone setting, UTC if unset).

## Flows

**F1. Promote a comment (or selected text) to a decision**
1. In a discussion, a member opens a comment's menu and chooses **Promote to decision**, or selects text inside a comment and chooses **Promote selection** from the small bar that appears.
2. The new-decision form opens with the question prefilled from the selection (or the comment's first line, up to 240 characters) and the source quoted under it: author, time, the quoted text and a link.
3. The member chooses a type, edits the question and fields, and chooses **Propose**.
4. The decision is created as a proposal with its source discussion, the source comment and the quoted text. The comment shows **Promoted to a decision** with a link; the decision shows **From a comment by …** with the quote and a link back.
5. **Promote to decision** on a discussion works as today, now with the type step.

**F2. Ask and answer a question**
1. The author of a comment (or a manager) chooses **Mark as question** from its menu. The comment shows a "Question" badge and "Open".
2. The question appears in the discussion's **Open questions** strip, in the workspace pulse count, and in decision health.
3. Anyone with permission (Permissions) answers it by choosing **Mark as answer** on a reply in the same discussion, or by promoting it to a decision (F1). The badge becomes "Answered" with a link to the answer or decision; the asker is notified.
4. A question can be reopened by the asker or a manager.

**F3. Disagree and commit**
1. A reviewer asked to review a proposal sees **Approve**, **Disagree and commit** and **Object**.
2. **Disagree and commit** requires a reason (10 to 2,000 characters). It counts as an approval for the review rule.
3. On the decision, reviews show "Agreed" and "Disagreed and committed" lists, each disagreement with its reason. Editing the proposal resets it like any review response (today's reset rule).

**F4. Add a dissent note to a finalized decision**
1. On a finalized or superseded decision, any member chooses **Record dissent**, writes why (10 to 2,000 characters) and saves.
2. The note shows under "Dissent" with author and date. The author can edit it (the earlier text is kept and viewable) or withdraw it. One note per member per decision.
3. The decision's owner is notified. The decision itself does not change.

**F5. Choose a type and fill its template**
1. On the new-decision form, the member picks a type: General, ADR, RFC, Product, Policy or Incident (General is selected first).
2. The form shows the shared core (question, outcome) and that type's fields (table in States and copy). General shows today's rationale, alternatives and follow-up.
3. Changing the type keeps what was typed in fields both types share; text in fields the new type lacks is kept in the draft until the form is closed, and the member is told "Fields not in ADR are kept until you close the form."
4. The type and fields show on the decision page, in revisions and in search. Existing decisions are General.

**F6. Compare options in a matrix**
1. On the form or the decision page (stewards, while proposed), the member chooses **Add options matrix**.
2. They add 2 to 8 options and 1 to 10 criteria, each criterion with a weight from 1 to 5, and score each option per criterion from 1 to 5.
3. Totals (sum of weight × score) are computed and shown, the highest first; the member marks the chosen option (by default the highest; another choice needs no reason but shows "Chosen over a higher total").
4. The matrix is saved with the decision and its revisions; after finalization it is read-only.

**F7. Set confidence, reversibility, owner, assumptions and a revisit date**
1. On the form or later (stewards), the member sets confidence (low, medium, high), reversibility (easy to undo, costly to undo, one-way door), the owner (any member; the creator by default), up to 10 assumptions (each up to 300 characters), and a revisit date (optional; quick picks 1, 3, 6 and 12 months).
2. Badges for confidence and reversibility show on the decision, in lists and in search results.

**F8. Revisit a decision**
1. On the revisit date, the owner gets a notification "Time to revisit: …", "Needs you" shows a **Revisit** item, and the next digest lists it under "Revisits due".
2. The owner opens **Revisit**, marks each assumption **Holds** or **Failed** (with an optional note), and chooses one of: **Keep, next revisit on …** (a new date), **Keep, no further revisit**, or **Supersede** (opens today's supersede flow).
3. The revisit is recorded on the decision's timeline; failed assumptions show a warning on the decision until a later revisit marks them holding or the decision is superseded.

**F9. Review the outcome**
1. When a decision is finalized, an outcome review date is set (default 90 days later; stewards can change it or turn it off).
2. On that date the owner is reminded as in F8 ("How did it go: …", "Needs you" **Outcome review**, digest).
3. The owner records the result (worked, partly worked, did not work, too early to tell), what the team learned (up to 2,000 characters) and the next step (keep, revisit on a date, supersede). "Too early to tell" requires a new review date.
4. The outcome shows on the decision with its date; earlier outcome reviews stay listed.

**F10. Link decisions and explore the graph**
1. On a decision page, a steward chooses **Link a decision**, searches by question, picks a decision in the same workspace and a link type: depends on, conflicts with, relates to.
2. Both decisions show the link (from the other side: "Needed by", "Conflicts with", "Related to"). Replaces/replaced by come from supersession and also show.
3. **Decisions → Graph** shows the workspace's decisions as nodes (status colour plus a status shape, so not colour only) and links as edges styled by type. Choosing a node opens the decision; filters for type and status apply; a **List** tab shows the same links as an accessible table.

**F11. Read the timeline**
1. **Decisions → Timeline** lists decisions grouped by month (decided date for finalized and superseded, created date for proposals), newest first, with filters for type, owner, status and confidence.
2. Each entry shows the type, status, owner, badges and the events that happened that month (finalized, superseded, revisited, outcome reviewed).

**F12. Check decision health**
1. **Decisions → Health** shows counts: overdue revisits, proposals waiting on review for more than 7 days, failed assumptions, open questions, outcome reviews due, and decisions with no owner.
2. Each count opens the matching filtered list. Home shows a compact health card for each workspace with any non-zero count.

**F13. Save a view**
1. On the decisions list, timeline or discussions list with filters applied, a member chooses **Save view**, names it (1 to 60 characters) and saves.
2. The view appears in the sidebar under the workspace's "Views" heading. Opening it restores the page and filters. It can be renamed, reordered (move up, move down) and deleted.

## Functional requirements

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Promote a comment. | 1 | Given a comment the member can see, when they choose Promote to decision and propose, then a proposal exists with `sourceDiscussionId` of the comment's discussion, `sourceCommentId` of the comment, and the comment shows "Promoted to a decision" linking to it. |
| FR-2 | Promote selected text. | 1 | Given a selection of 1 to 1,000 characters inside one comment's rendered body, when the member chooses Promote selection and proposes, then the decision stores the selected text as `sourceQuote` and shows it as a quote with the comment's author and a link to the comment. Selections spanning comments offer no promote bar. |
| FR-3 | The source survives edits and deletion. | 1 | Given a promoted comment that is later edited or deleted, then the decision keeps its quote; a deleted source shows "The comment was deleted" instead of the link. |
| FR-4 | Mark a question. | 2 | Given a comment, when its author or a manager marks it as a question, then it shows "Question · Open" and appears in the discussion's Open questions strip. Other members do not see Mark as question. |
| FR-5 | Answer a question. | 2 | Given an open question, when the asker, the discussion's author or a manager chooses Mark as answer on a reply in that discussion, then it shows "Answered" linking to that reply, leaves the strip and the counts, and the asker is notified (unless they answered it). |
| FR-6 | A question promoted is answered. | 2 | Given an open question, when it (or text in it) is promoted and the proposal created, then the question shows "Answered by a decision" linking to it. |
| FR-7 | Reopen a question. | 2 | Given an answered question, when the asker or a manager chooses Reopen, then it is open again and counted again. |
| FR-8 | Open questions are counted. | 2, 8 | Given open questions in a workspace, then the workspace pulse shows "Open questions: N" and decision health counts them; a deleted comment's question is not counted. |
| FR-9 | Disagree and commit. | 3 | Given a pending review, when the reviewer chooses Disagree and commit with a 10 to 2,000 character reason, then the review state is DISAGREE_COMMIT, the reason is shown, and it counts as an approval for ALL and AT_LEAST rules. Without a reason it is refused. |
| FR-10 | Agreed and disagreed lists. | 3 | Given a decision with reviews, then the decision shows "Agreed" (APPROVED) and "Disagreed and committed" (DISAGREE_COMMIT, with reasons) lists, before and after finalization. |
| FR-11 | Dissent note. | 3 | Given a finalized or superseded decision, when a member records dissent with a 10 to 2,000 character reason, then it shows under Dissent with their name and date, and the owner is notified. A second note by the same member is refused; they edit the first instead. Proposals show no Record dissent (they use reviews). |
| FR-12 | Dissent history and withdrawal. | 3 | Given a dissent note, when its author edits it, then the new text shows with "Edited" and earlier versions are viewable; when they withdraw it, it no longer shows and the withdrawal is in the activity feed. |
| FR-13 | Decision types. | 4 | Given the new-decision form, then the six types are offered with General selected; given a type, then exactly its fields (States and copy) are shown; the saved decision shows its type and fields; existing decisions read as General with their current fields. |
| FR-14 | Template fields are limited and validated. | 4 | Given template fields, then each is optional except the type's required field (marked), each is at most 5,000 characters, and unknown fields are refused by the server. |
| FR-15 | Changing type keeps shared text. | 4 | Given a draft with text, when the type changes, then fields with the same key keep their text and the rest are kept until the form closes, with the notice in F5. |
| FR-16 | Types are filterable and searchable. | 4, 8 | Given decisions of several types, then the decision list, timeline, graph and search can filter by type, and words in template fields match in search. |
| FR-17 | Options matrix. | 4 | Given 2 to 8 options and 1 to 10 criteria with weights 1 to 5 and scores 1 to 5, then each option's total is the sum of weight × score, options are shown by total (ties by entry order), and the chosen option is marked. Values outside the ranges are refused. |
| FR-18 | Matrix lifecycle. | 4 | Given a proposal, then stewards can add, edit or remove its matrix; given a finalized or superseded decision, then the matrix is read-only; every change is a decision revision showing the matrix. |
| FR-19 | Confidence and reversibility. | 5 | Given a decision, then stewards can set confidence (LOW, MEDIUM, HIGH) and reversibility (EASY, COSTLY, ONE_WAY), shown as badges with text (not colour only) on the decision, in lists and in search results, and filterable. |
| FR-20 | Owner. | 5 | Given a new decision, then its owner is its creator; stewards can change the owner to any current member; existing decisions get their creator as owner, or none if the creator has left or been erased; a removed member stops being owner (owner becomes none). |
| FR-21 | Assumptions. | 5 | Given a decision, then stewards can add up to 10 assumptions of 1 to 300 characters, edit and remove them; each has a state HOLDING (default) or FAILED with an optional note. |
| FR-22 | Revisit date. | 5 | Given a decision, then stewards can set or clear a revisit date at least tomorrow; the decision shows "Revisit on …" or "Revisit overdue since …". |
| FR-23 | Revisit reminder. | 5 | Given a decision whose revisit date is due and that is not superseded or deleted, when the reminder job runs, then its owner gets exactly one REVISIT_DUE notification for that date, "Needs you" lists a Revisit item, and the next digest lists it under "Revisits due". No owner: it shows in health only. |
| FR-24 | Record a revisit. | 5 | Given a due or upcoming revisit, when the owner (or a manager) records it with each assumption marked and Keep with a next date, Keep with no revisit, or Supersede, then the assumptions' states update, the revisit date becomes the next date (or none), the Revisit item and notification clear, and the revisit is in the timeline and activity feed. |
| FR-25 | Failed assumptions warn. | 5 | Given an assumption marked FAILED, then the decision shows "An assumption failed" with the assumption, until it is marked HOLDING or the decision is superseded; decision health counts it. |
| FR-26 | Outcome review date. | 6 | Given a decision is finalized, then its outcome review date is 90 days later unless the steward chose another date or none; stewards can change it later. |
| FR-27 | Outcome reminder. | 6 | Given a finalized decision whose outcome review date is due, then the owner gets exactly one OUTCOME_REVIEW_DUE notification, "Needs you" lists Outcome review, and the digest lists it. |
| FR-28 | Record an outcome. | 6 | Given a finalized decision, when the owner or a manager records a result (WORKED, PARTLY, DID_NOT_WORK, TOO_EARLY), up to 2,000 characters of learning and a next step, then it shows on the decision with its date and author, the outcome review date clears (or moves to the new date for TOO_EARLY, which requires one), and the reminder clears. Earlier outcome reviews stay listed. |
| FR-29 | Link decisions. | 7 | Given two decisions in the same workspace, when a steward of the first links them as DEPENDS_ON, CONFLICTS_WITH or RELATES_TO, then both pages show the link with the right wording for each side. Links across workspaces, to itself, duplicates (same pair and type) and DEPENDS_ON cycles are refused. |
| FR-30 | Remove a link. | 7 | Given a link, when a steward of either decision removes it, then it no longer shows on either side and the removal is in the activity feed. |
| FR-31 | Decision graph. | 7 | Given a workspace, when Decisions → Graph opens, then it shows its non-deleted decisions (up to the 300 most recently updated, with "Show all") as nodes with a text label, status shape and colour, and every link and supersession between shown nodes as an edge by type; choosing a node opens the decision; the type and status filters apply. |
| FR-32 | Graph alternative. | 7, 10 | Given the graph page, then a List tab shows every shown link as a table (from, link type, to) reachable by keyboard and screen readers, and the graph itself is keyboard navigable (Tab through nodes, Enter opens). |
| FR-33 | Timeline. | 8 | Given a workspace, then Decisions → Timeline groups decisions by month of their decided date (or created date for proposals), newest first, with type, status, owner, badges and that month's events (finalized, superseded, revisited, outcome reviewed), loading 50 at a time. |
| FR-34 | Filters. | 8 | Given the decision list, timeline or graph, then filters for type, owner (including "No owner"), status and confidence combine, are kept in the address, and survive a reload. |
| FR-35 | Health counts. | 8 | Given a workspace, then Decisions → Health shows overdue revisits, proposals with a pending review older than 7 days, decisions with a failed assumption, open questions, outcome reviews due, and decisions with no owner (excluding superseded and deleted, except open questions), each matching the data, and each opening its filtered list. |
| FR-36 | Health on Home. | 8 | Given workspaces with a non-zero health count, then Home shows a health card per such workspace with its counts and links; with all zero, no card. |
| FR-37 | Save a view. | 9 | Given filters on the decision list, timeline or discussions list, when a member saves a view with a 1 to 60 character name, then it appears in their sidebar under that workspace's Views and reopens the same page and filters. Up to 50 views per member per workspace. |
| FR-38 | Manage views. | 9 | Given a saved view, then its owner can rename it, move it up or down, and delete it; other members never see it. A view whose filters name a removed member or unknown value opens with that filter dropped and a notice. |
| FR-39 | Activity events. | 10 | Given a promote, question asked, answered or reopened, dissent recorded, edited or withdrawn, link added or removed, revisit recorded or outcome reviewed, then one activity event is written in the same transaction and shows in the workspace activity feed. |
| FR-40 | Notifications. | 10 | Given REVISIT_DUE, OUTCOME_REVIEW_DUE, QUESTION_ANSWERED and DISSENT_ADDED, then the recipient gets an in-app notification respecting their notification levels; none sends an email of its own. |
| FR-41 | Digest. | 10 | Given a member with revisits or outcome reviews due, or open questions they asked, then their daily digest has "Revisits due" and "Open questions" sections (up to 5 each, with links), and an otherwise empty digest is still skipped. |
| FR-42 | Revisions include the new fields. | 4, 5 | Given an edit of type, template fields, matrix, confidence, reversibility, owner, assumptions, revisit or outcome review dates, then a decision revision is recorded with the full new values and the history view shows what changed. |
| FR-43 | Live updates. | 10 | Given a page from F1 to F13 open in two tabs or by two members, when a change in this FRD happens in one, then the other updates within 5 seconds without a refresh, keeping drafts and scroll position. |
| FR-44 | Export and erasure. | 10 | Given an account export, then it includes the member's dissent notes, questions they asked, outcome reviews and saved views; given erasure, then dissent notes and outcome reviews keep their text with the author shown as "Former member", and saved views are deleted. |
| FR-45 | Landing pages and changelog. | 10 | Given the release, then the Features page describes the H2 features and the Changelog has an entry. |

## Non-functional requirements

| ID | Requirement | Measure |
| --- | --- | --- |
| NFR-1 | Additive data change. | One migration that only adds tables, columns and enum values (and recreates the decision search column to include template text); existing decisions read unchanged as General. Tested by running the migration on a copy of the seed with decisions and comparing reads. |
| NFR-2 | Record integrity. | Decision revisions stay immutable; dissent edits keep earlier versions; every action in FR-39 writes its activity event in the same transaction (tested by forcing a failure after the change). |
| NFR-3 | Fast enough. | For a workspace of 1,000 decisions and 2,000 links (seeded in the real-database test), the timeline page, health counts and graph data each answer in under 300 ms at the 95th percentile in CI; the graph lays out 300 nodes in under 100 ms in the browser. |
| NFR-4 | Accessible. | New screens pass WCAG 2.2 AA in light and dark (the automated check: 0 violations); the matrix is a table with headers; badges carry text; the graph has the List alternative and keyboard focus. |
| NFR-5 | Responsive. | Every new screen works at phone (390 px), tablet (820 px) and desktop (1440 px) widths with no horizontal page scroll; the graph pans and zooms by touch and buttons. |
| NFR-6 | Reminders are exactly once. | The reminder job is idempotent: running it twice in an hour, or concurrently, creates one notification per decision and date (tested). |
| NFR-7 | Permissions on the server. | Every mutation checks the Permissions table on the server; hidden buttons are not the only guard (tested per role). |
| NFR-8 | $0 and no new services. | No new paid service or heavy dependency; the graph is plain SVG with an in-repo layout; reminders run on the existing hourly GitHub Actions schedule. |
| NFR-9 | Rate limits. | New mutations use the shared limiter at the same budgets as similar existing routes (30 a minute for creates, 60 for edits). |

## Permissions

| Action | Member | Steward of the decision | Manager |
| --- | --- | --- | --- |
| Promote a discussion, comment or selection | Yes | Yes | Yes |
| Mark a comment as a question | Own comments | — | Any |
| Mark as answer, reopen | Asker; discussion author | — | Any |
| Disagree and commit | When asked to review | — | When asked to review |
| Record, edit, withdraw own dissent | Yes (finalized or superseded) | Yes | Yes |
| Set type, fields, matrix (while proposed) | — | Yes | Yes |
| Set confidence, reversibility, owner, assumptions, revisit and outcome review dates | — | Yes | Yes |
| Record a revisit or an outcome | — | Owner | Yes |
| Add or remove links | — | Steward of either decision | Yes |
| View graph, timeline, health | Yes | Yes | Yes |
| Saved views | Own only | Own only | Own only |

## States and copy

Template fields per type (key: label; * required):

| Type | Fields |
| --- | --- |
| General | rationale: Why; alternatives: Alternatives considered; followUp: Follow-up (today's columns) |
| ADR | context*: Context; consequences: Consequences; alternatives: Alternatives considered |
| RFC | summary*: Summary; motivation: Motivation; proposal: Proposal; drawbacks: Drawbacks; openQuestions: Open questions |
| Product | problem*: Problem; bet: The bet; successMetric: How we'll know it worked; alternatives: Alternatives considered |
| Policy | scope*: Who and what it covers; rule: The rule; exceptions: Exceptions |
| Incident | impact*: Impact; cause: Cause; fix: Fix; prevention: Prevention |

Badges: "Low confidence", "Medium confidence", "High confidence"; "Easy to undo", "Costly to undo", "One-way door". Outcome results: "Worked", "Partly worked", "Did not work", "Too early to tell".

Empty states:
- Graph: "No links yet. Link a decision from its page to see how your reasoning connects."
- Timeline: "No decisions yet. Proposals start from a discussion or a comment."
- Health, all zero: "Everything is in order: no overdue revisits, waiting reviews or open questions."
- Open questions strip, none: hidden.
- Views, none: "Save the filters you use often. They'll show here."

Errors:
- Self or duplicate link: "These decisions are already linked that way." / "A decision can't link to itself."
- Cycle: "That would make a loop: … already depends on this decision."
- Dissent on a proposal: "Use a review to disagree before it's finalized."
- Second dissent note: "You've already recorded dissent here. Edit it instead."
- Stale edit (the existing version check): "Someone changed this decision. Reload to see their changes."

## Out of scope

- AI drafting or contradiction checks (H6); workspace-defined templates or fields; shared saved views; email reminders beyond the digest; graph clustering and auto-layout options; tasks from follow-ups (H5); polls (H3); pages and embeds (H4); private decisions and per-resource permissions (H7).

## Traceability

| PRD goal | FRs and NFRs |
| --- | --- |
| 1. Promote to decision | FR-1, FR-2, FR-3, FR-6 |
| 2. Open questions | FR-4 to FR-8 |
| 3. Recorded dissent | FR-9 to FR-12 |
| 4. Types, templates, matrix | FR-13 to FR-18, FR-42 |
| 5. Confidence, reversibility, owner, assumptions, revisits | FR-19 to FR-25, FR-42, NFR-6 |
| 6. Outcome reviews | FR-26 to FR-28 |
| 7. Links and graph | FR-29 to FR-32, NFR-3 |
| 8. Timeline and health | FR-8, FR-16, FR-33 to FR-36, NFR-3 |
| 9. Saved views | FR-37, FR-38 |
| 10. Live, responsive, searchable, notified | FR-39 to FR-45, NFR-4, NFR-5 |
| Constraints | NFR-1, NFR-2, NFR-7, NFR-8, NFR-9 |
