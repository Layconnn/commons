# FRD: Public Premises

Status: draft for the author's review, 2027-01-01 · Issue #457. Requirements for `PRD.md`; design in `TDD.md`.

## Summary

A premise is a numbered public statement with an answer. Commons checks the source of each holding premise daily. A curator confirms changes. Ten minutes later, decisions resting on it reopen.

Words used here:

- **Premise**: a public statement with a number, `P-0031`. Its **answer** is "Still true" or "No longer true".
- **Reason**: an assumption on a decision (H2). A reason may be linked to a premise.
- **Finding**: something a check noticed, waiting for the curator.
- **Change**: a confirmed move of an answer. Changes are never deleted.
- **Curator**: an account listed in `PREMISE_CURATORS`. Not a workspace role.
- **Reopened**: a decided decision with at least one open reopening. Its status is still Decided.

## Flows

**F1. A fact changes.** The daily check reads Redis's licence file and finds a different file. It reads again and gets the same result. A finding opens; the public page says a person is looking. The curator sees a card on Home, opens it, reads the source, presses Confirm. The page now says "No longer true". Ten minutes later the sweep reopens the decisions. Each owner gets one notification and a card under Needs you.

**F2. A false alarm.** Same start. The curator sees that only the copyright year changed, presses "Not a real change" and picks "Only the wording changed". The answer stays and nobody else hears of it.

**F3. A slip.** The curator confirms the wrong finding and presses Undo within 10 minutes. The answer returns, the entry is marked Corrected, and no decision reopened.

**F4. A mistake found the next day.** The curator corrects the change with a reason. Reopenings it caused close, reasons return to "holds", and the people who were told are told again.

**F5. Keeping a decision.** The owner opens the record: the cause, what it rests on, why it was chosen, what was turned down and who objected. They press "Keep it", write why, and the marker goes. The history holds the reopening and the reason.

**F6. Replacing a decision.** The owner presses "Discuss a replacement". A discussion opens with the old decision linked. When its new decision replaces the old one, the reopening closes as Replaced.

**F7. Linking a reason.** While editing a decision's assumptions, a member picks "Link a public premise", searches "redis" and chooses P-0031. It is already no longer true, so a dialog asks: "Link and reopen the decision" or "Link only".

**F8. Checking a repository.** A visitor pastes `owner/repo`. Within seconds they see each premise the repository depends on or mentions that is no longer true, with the file it was found in.

## Functional requirements

### The register

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Premises are numbered from 1 and shown as `P-` and at least four digits. A number is never reused or changed | G1 | Given P-0031 exists, then no import or action can give 31 to another statement |
| FR-2 | `/premises` lists published premises with number, statement, answer and date; filters All, Still true, No longer true; text search; the real count | G1 | Given 42 published and 5 drafts, then the page says 42 and shows no draft. Filters and search are in the address |
| FR-3 | `/premises/P-0031` shows the answer, statement, why it matters, what changed (dated, each with its source), when it still holds, "If you relied on it", how it is checked, last checked, history | G1, G4 | Given the page is opened without an account, then all of it is readable without JavaScript |
| FR-4 | Any spelling of a number (`/premises/31`, `/premises/p-31`) goes to the canonical address. An unknown or unpublished number is a 404 | G4 | `/premises/31` answers with a permanent redirect to `/premises/P-0031` |
| FR-5 | The page states where things stand, in words | G1 | See "States and copy" |
| FR-6 | "Cite it" copies "while P-0031 holds" and a link | G4 | Given the clipboard is refused, then the text is selected for the person to copy |
| FR-7 | "Use in a decision" sends a signed-in person to a picker of their own open decisions in workspaces where they can edit; a signed-out person signs in first and returns there | G2 | The premise is kept through sign-in |
| FR-8 | "Suggest a correction" opens a new issue on the Commons repository with the number filled in | G1 | No personal data is put in the address |
| FR-9 | The public page never says who confirmed or how many decisions rest on a premise | G1 | The page and the JSON hold neither |

### Checks

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-10 | Each published premise that is still true has exactly one check: REPO_LICENSE, END_DATE, NPM_DEPRECATED or REPO_ARCHIVED. One that is no longer true is settled and is not checked | G1 | A file without a check and with the answer "holds" fails the build |
| FR-11 | Each premise is checked once per UTC day, including after a failed run | G1 | Given two sweeps run at once, then one check is recorded |
| FR-12 | A check's outcome is UNCHANGED, DIFFERENT or UNREADABLE. Anything not expressly understood is UNREADABLE | G1 | A 404, a redirect to a different repository id, a timeout, a 200 with an unexpected body: all UNREADABLE |
| FR-13 | DIFFERENT is read a second time. Only if both agree does a finding open. A premise has at most one open finding | G1 | Given the second read says UNCHANGED, then no finding opens |
| FR-14 | No check changes an answer, and no code path outside the curator's actions can | G1 | A test runs every outcome for every kind and asserts the answer is the same |
| FR-15 | A passed END_DATE opens a finding on the day after. Its source date is shown; the answer still waits for a person | G1 | Node 22 (30 April 2027): on 1 May the page says "The date has passed. Waiting for a person to confirm." |
| FR-16 | Check results are kept 90 days. Findings, changes and events are kept for ever | G1 | The sweep deletes only old UNCHANGED and UNREADABLE results |

### The curator's screen

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-17 | Only accounts in `PREMISE_CURATORS` with two-step sign-in on can open `/premises/curate` or call its procedures. Everyone else gets a 404. A listed curator without two-step sign-in is told to turn it on | G1 | A workspace creator who is not listed gets NOT_FOUND from every procedure |
| FR-18 | An open finding shows as a card on the curator's Home and in the count on the curate page, and is pushed to devices where push is on | G1 | The card appears without a refresh |
| FR-19 | A finding is one screen, in this order: "Is this real?"; the statement and number; **What changed** in one plain sentence with the old and new value; **See for yourself**, a button to the source; **Answer now** and **Answer if you confirm**; **What happens next** (see FR-20); then **Confirm** and **Not a real change** | G1 | At 360 px wide everything up to both buttons fits in two screens of scrolling; the buttons stay at the bottom edge. No check name, hash or other internal word appears outside a closed "Technical details" |
| FR-20 | "What happens next" counts decisions and workspaces, never names: "7 decisions in 3 workspaces will reopen in 10 minutes." With none: "No decision rests on this yet. Only the public page will change." | G1 | The procedure returns two numbers and nothing else about workspaces |
| FR-21 | Confirm shows three filled-in fields: the day it changed, one sentence for the public page, and the source link. All are required and editable. The day cannot be in the future | G1 | The curator can press Confirm without typing when the suggestion is right. An empty field is refused |
| FR-22 | "Not a real change" asks why with three choices: "Only the wording changed", "It changed, but the statement is still true", "Commons read it wrong"; a note is optional. For the first two, what was found becomes the new baseline | G1 | After "Only the wording changed", tomorrow's check is UNCHANGED. After "Commons read it wrong" the finding closes, and the same value does not open another for 7 days |
| FR-23 | After Confirm the screen says "Confirmed. Decisions reopen at 14:32." with Undo until then | G1 | Undo before the sweep starts means no decision is touched. If it has started, Undo becomes Correct (FR-25) |
| FR-24 | Two people or tabs cannot settle a finding twice | G1 | The second gets "Already settled" and sees the result |
| FR-25 | A curator can correct any confirmed change later, with a reason of 10 characters or more. The change stays in public history, struck through, marked "Corrected", with the reason | G1 | The answer returns to what it was before. Only the latest uncorrected change can be corrected |
| FR-26 | A curator can change an answer without a finding (a reader's report, or true again), with the same three fields and the same hold | G1 | It is recorded as "by hand" |
| FR-27 | New premises arrive as drafts. The curator reads the statement, the quoted evidence and the source, then publishes one at a time or sends it back with a note | G1 | There is no action that publishes several |
| FR-28 | Every publish, confirm, rejection, undo, correction and text edit adds an event with the account, the time and the before and after | G1 | Events cannot be edited or deleted from the app |

### Linked reasons

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-29 | Whoever can edit a decision's assumptions can link one to a published premise or unlink it. A new reason can be made from a premise | G2 | A reason has at most one premise, and a decision cannot link the same premise twice |
| FR-30 | A linked reason's state follows the premise. It cannot be set by hand, in the form or through the API. Unlinking keeps the last state and makes it editable | G2 | A request that sets a linked reason to "holds" while the premise is false is refused |
| FR-31 | Linking a premise that is no longer true to a decided decision asks "Link and reopen the decision" or "Link only". On a proposal it links and marks the reason failed | G2 | "Link only" marks the reason failed and acknowledged; the decision is not reopened |
| FR-32 | A reason shows its number, the answer and a link to the public page | G2 | Deleting or replacing a decision does not affect the premise |

### Reopened decisions

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-33 | After the hold, for each decision with a linked reason still marked as holding: the reason becomes failed with the change's sentence; a DECIDED decision gets a reopening; a revision and an activity entry by "Commons" are written | G2 | Given the sweep dies halfway, then the next run finishes and no decision is reopened twice |
| FR-34 | A PROPOSED decision is not reopened. Its reason fails and its author is notified. A replaced or deleted decision is untouched | G2 | Three decisions, one of each: only the first two change |
| FR-35 | The record shows, above everything else: what gave way, when, "Keep it" and "Discuss a replacement". Reasons, rejected options, objections and dissent follow | G2, G3 | Given two reasons gave way, then both are listed under one marker |
| FR-36 | "Keep it" needs a reason of 1 to 2,000 characters. It closes every open reopening on the decision and marks the failed reasons as acknowledged | G3 | The marker goes in every open tab. History shows who kept it, when and why |
| FR-37 | "Keep it" refuses if the decision changed since the page loaded | G3 | The text typed is kept and the new state is shown |
| FR-38 | "Discuss a replacement" opens the new discussion form with a title and a link to the decision filled in. Nothing is created until it is submitted | G3 | Anyone who can start a discussion can use it |
| FR-39 | Replacing a reopened decision closes the reopening as Replaced | G3 | Needs you no longer lists it |
| FR-40 | If a change is corrected: open reopenings it caused close as Corrected; reasons it failed return to "holds"; the same people are notified. A decision already kept or replaced keeps that outcome, and its owner is told | G2 | A reason someone has since unlinked is not touched |
| FR-41 | If a premise becomes true again, the reason returns to "holds". The decision stays reopened, and says "True again since 3 March" | G2 | "Keep it" then offers "The premise is true again" as text to edit |
| FR-42 | A kept decision reopens again only for a new change | G2 | Later checks of the same state do nothing |

### Everywhere else

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-43 | Needs you lists a reopened decision for its owner; without one, its author; without either (or if they left), the workspace's managers. It ranks just below a requested review | G2 | It goes when the reopening closes, not when it is read |
| FR-44 | One notification per decision, change and person; it follows notification preferences and sits in the "about you" group | G2 | Muted workspaces stay muted |
| FR-45 | Decision lists, the timeline, the graph and search show "Reopened" in words beside Decided. Lists and search can filter by it | G2 | Counts of decided decisions do not change |
| FR-46 | Health gains "Reopened". "Failed assumptions" leaves out acknowledged ones | G2 | A kept decision counts in neither |
| FR-47 | The downloaded ADR and the account export hold the premise number, the answer at that time and the reopenings | G2 | A closed account shows as "Former member" on a "Keep it" |
| FR-48 | `/workspace/[id]/reasons` lists reasons by premise, then private ones, with the decisions resting on each; filter "Gave way" | G2 | It lists only decisions the viewer can read |
| FR-49 | Home shows "What we rely on" for the current workspace: how many reasons are marked as holding, and which gave way | G2 | It says "marked as holding", because a private reason is not checked by anyone |

### Open data and the repository check

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-50 | `GET /api/premises/v1/premises` and `/premises/P-0031` answer JSON without a key, from any origin, with an ETag, the licence name and link, and the credit line to use | G4 | No draft, curator, finding detail or count of decisions is in it |
| FR-51 | `/premises/check` accepts `owner/repo` or a github.com address and checks that repository's default branch | G5 | Any other host, a longer path, a port or a credential in the address is refused before any request |
| FR-52 | It reads at most 30 files of at most 256 KB, chosen by a fixed order, within 8 seconds, and says how many it read | G5 | A large repository ends with "We read 30 files of this repository" |
| FR-53 | Each result names the file and one of three kinds of evidence: **names it** ("Node 18 is set in .nvmrc"), **depends on it** ("request is a dependency in package.json"), **mentions it** ("docs/adr/0007.md mentions Redis"). A file that cites a number shows "cites P-0031" | G5 | The word "decided" never appears in a result. A version range such as `>=18` is not read as Node 18 |
| FR-54 | A result says what the premise says and when it still holds. It does not say the repository is wrong | G5 | For Redis with no version found: "If you run 7.4 or later…" |
| FR-55 | Nothing found, private or missing, GitHub down, and too busy each have their own plain message. Private and missing read the same | G5 | See "States and copy" |
| FR-56 | A result can be shared as a link that runs the check again. Nothing about the repository is stored beyond a 24-hour cache | G5 | The cache holds results, not file contents |

## Non-functional requirements

| ID | Requirement | Measure |
| --- | --- | --- |
| NFR-1 | Live by default: reopening, keeping, linking, findings and the curator's count update open pages without a refresh | A two-browser test for each; within 5 seconds |
| NFR-2 | An open public page picks up a confirmed change | Within 90 seconds while visible; no live connection for signed-out visitors |
| NFR-3 | Reopening is repeatable and survives a crash | Test stops the sweep between any two decisions |
| NFR-4 | Reopening 1,000 decisions | Under 4 minutes of sweep time on Neon's free plan |
| NFR-5 | The public pages come from cache | No database read for a cached page |
| NFR-6 | Repository checks cannot reach any host but `api.github.com` | Unit test over hostile inputs |
| NFR-7 | Limits: 3 repository checks a minute and 10 an hour per address; 120 uncached an hour in all; open data 60 a minute per address | Existing rate limiter |
| NFR-8 | No AI anywhere in this project | No import from `server/ai` |
| NFR-9 | WCAG 2.2 AA; answers never shown by colour alone; 360 px to full width; light and dark | axe and keyboard tests |
| NFR-10 | $0, no new required setting | `PREMISE_CURATORS` unset: everything public works and nothing can be confirmed |

## Permissions

| Action | Visitor | Guest (H7) | Member | Owner of the decision | Manager | Curator |
| --- | --- | --- | --- | --- | --- | --- |
| Read premises, cite, open data, check a repository | Yes | Yes | Yes | Yes | Yes | Yes |
| See a reopened marker | No | On decisions shared with them | Yes | Yes | Yes | As their role |
| Link or unlink a reason | No | No | If they can edit assumptions | Yes | Yes | As their role |
| Keep a decision | No | No | Only its author when it has no owner | Yes | Yes | As their role |
| Replace a decision | No | No | As today | As today | Yes | As their role |
| Reasons page | No | No | Yes | Yes | Yes | As their role |
| Publish, confirm, reject, undo, correct | No | No | No | No | No | Yes |

Being a curator gives no access to any workspace.

## States and copy

| State | Words |
| --- | --- |
| Holds | "Still true. Last checked 1 January 2027." |
| Gave way | "No longer true since 20 March 2024." |
| Finding open | "A check found a change on 4 January. A person is looking at it. The answer has not changed." |
| End date passed | "The date has passed. Waiting for a person to confirm." |
| No readable check for 7 days | "Not checked since 2 January. We could not read the source." |
| Settled | "Settled. This is no longer checked daily." |
| Corrected | "Corrected on 5 January: the license had not changed. The entry below was wrong." |
| Reopened record | "Redis is no longer BSD licensed. This decision reopened on 20 March." |
| Keep | "Why does it still stand?" · "Keep decision" |
| Curator, nothing to do | "Nothing to confirm. Commons checked 42 premises today." |
| Curator, already settled | "This was settled at 14:20. Here is what was recorded." |
| Check, nothing found | "We read 18 files and found nothing in the register that is no longer true. That covers the 42 facts we track." |
| Check, private or missing | "We can't read that repository. It may be private, or the name may be wrong." |
| Check, GitHub down | "GitHub isn't answering right now. Try again in a few minutes." |
| Check, limit | "A lot of people are checking right now. Try again at 15:00." |

## Out of scope

AI matching; private sources; voting; a comment scanner; writing to repositories; emailing maintainers; GitLab and Bitbucket; private repositories; lockfiles; reopening by hand; withdrawing a premise; following a premise without a decision; more check kinds; translations.

## Traceability

| PRD goal | Requirements |
| --- | --- |
| G1 | FR-1 to FR-5, FR-8 to FR-28 |
| G2 | FR-7, FR-29 to FR-35, FR-40 to FR-49 |
| G3 | FR-35 to FR-39 |
| G4 | FR-3, FR-4, FR-6, FR-50 |
| G5 | FR-51 to FR-56 |
| G6 | NFR-10 |
