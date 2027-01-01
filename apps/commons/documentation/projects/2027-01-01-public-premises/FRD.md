# FRD: Public Premises

Status: first release approved for building by the author, 2027-01-01, starting with A1, A3 and A13a; the whole document approved 2027-01-01 · Issue #457. Requirements for `PRD.md`; design in `TDD.md`.

## Summary

A premise is a numbered public statement with an answer. While someone writes a decision, Commons shows any premise it relies on that is no longer true. After that it watches: Commons checks the source of each holding premise daily. A curator confirms changes. Ten minutes later, decisions resting on it reopen.

Words used here:

- **Premise**: a public statement with a number, `P-0031`. Its **answer** is "Still true" or "No longer true".
- **Reason**: an assumption on a decision (H2). A reason may be linked to a premise.
- **Notice**: the message beside a reason or field saying that a premise it relies on is no longer true.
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

**F8. Writing on an old fact.** A member proposes "Run the importer on Node 20" and adds the reason "Node 20 gets security fixes". Under it they read that this stopped on 30 April 2026. They press "Change it", write Node 24, and the notice goes. Commons offers to watch "Node 24 gets security fixes", and they accept.

**F9. Choosing it anyway.** Same start, but the customer's machines only run Node 20. They press "Rely on it anyway" and write that. The record shows the reason, the fact and the note to everyone who reads it.

**F10. A wrong match.** The reason says "Node 20 in the cluster diagram is the gateway". They press "Not about this". It does not come back on this decision, and the curator's count for that premise goes up by one.

**F11. No form.** Someone types `/decide Use Redis Stack for search` in a channel. The card posts as always. The new record shows "Check before you finalize: Redis Stack no longer gets maintenance releases."

## Functional requirements

### While writing

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-57 | The proposal form has "What does this rest on?": up to 10 reasons, each with its text and an optional premise. Today reasons can only be added after the decision exists | G2, G2b | They are saved with the decision in one step. Leaving it empty is fine |
| FR-58 | While a person types in a reason, the title, the outcome, or a field that states the choice, a notice appears beside it when the text relies on a premise that is no longer true | G2 | Within half a second after typing stops. It goes when the text no longer matches |
| FR-59 | A notice says: what is no longer true, since when, the source as a link, the number, and what the project suggests instead if it names something | G2 | For Node 20 it holds "30 April 2026" and a link to the Node.js schedule |
| FR-60 | Three answers. **Change it** moves the cursor to the matched words. **Rely on it anyway** needs a note of 1 to 500 characters. **Not about this** hides the notice for this decision | G2 | Each works by keyboard, and can be changed until the decision is replaced |
| FR-61 | Nothing is blocked. Proposing, saving and finalizing work with unanswered notices, and need no extra step | G2 | The Propose button never changes state because of a notice |
| FR-62 | "Rely on it anyway" keeps the reason on the decision, linked, marked as no longer true and acknowledged, with the note. If the words were in another field, a reason is added with the premise's statement | G2 | The decision is not reopened. The note shows on the record with the person's name |
| FR-63 | Only published premises are used, with the answer the curator confirmed. A change still in its 10-minute hold, and an open finding, show nothing | G1, G2 | An undone confirmation never reached a form |
| FR-64 | A premise that is still true is offered only beside a reason, as one quiet line: "Watch this: P-0052, true until 30 April 2028". It is never shown as proof that the reason is right | G2b | Accepting links it. It is not offered in other fields |
| FR-65 | Matching uses fixed rules on exact names, versions and identifiers, and no AI. The rules are in the TDD | G2 | The same text and register always give the same result |
| FR-66 | Commons stays silent when unsure: open version ranges, rejected options, comparisons, history, quotes and code blocks do not match. A licence premise matches only when the text states the licence | G2 | Each of the 29 false hits from the test, as written text, gives no notice |
| FR-67 | At most three notices at once in a form, in the order of the text; "2 more" opens the rest. One per premise | G2 | |
| FR-68 | Where there is no form (`/decide`, lines proposed from meeting notes), the same check runs on saving and the notices wait on the record as "Check before you finalize", shown to everyone and answerable by those who can edit its reasons | G2 | The slash command and the meeting panel behave and answer exactly as before |
| FR-69 | Finalizing runs the check again on the saved text and lists unanswered notices in the dialog. Finalize stays one press | G2 | A fact that changed between proposing and finalizing is shown |
| FR-70 | The AI draft's text is checked like a person's, after it is in the form. Notices are not sent to the AI | G2 | Works with AI turned off |
| FR-71 | With H7: creating a decision through the API answers with its notices, and never fails because of one. Its imports create no decisions, so they need nothing | G2 | |
| FR-72 | The curator sees, for each premise, how many notices were answered and how many "Not about this", and can switch its matching off | G1, G2 | Two numbers. No text, name or workspace. Switching off leaves the premise public and linkable |

### The register

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Premises are numbered from 1 and shown as `P-` and at least four digits. A number is never reused or changed | G1 | Given P-0031 exists, then no import or action can give 31 to another statement |
| FR-2 | `/premises` lists published premises with number, statement, answer and date; filters All, Still true, No longer true; text search; the real count | G1 | Given 42 published and 5 drafts, then the page says 42 and shows no draft. Filters and search are in the address |
| FR-3 | `/premises/P-0031` shows the answer, statement, why it matters, what changed (dated, each with its source), when it still holds, "If you relied on it", how it is checked, last checked, history | G1, G4 | Given the page is opened without an account, then all of it is readable without JavaScript |
| FR-4 | Any spelling of a number (`/premises/31`, `/premises/p-31`) goes to the canonical address. An unknown or unpublished number is a 404 | G4 | `/premises/31` answers with a permanent redirect to `/premises/P-0031` |
| FR-5 | The page states where things stand, in words | G1 | See "States and copy" |
| FR-6 | "Cite it" copies "while P-0031 holds" and a link | G4 | Given the clipboard is refused, then the text is selected for the person to copy |
| FR-7 | "Use in a decision" sends a signed-in person to a picker of their own open decisions in workspaces where they can edit; a signed-out person signs in first and returns there | G2b | The premise is kept through sign-in |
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
| FR-26 | A curator can change an answer without a finding (a reader's report, or true again), with the same three fields and the same hold | G1 | It is recorded as "by hand". History shows every turn: for Elasticsearch, open source until 2021, not until 2024, then again |
| FR-27 | New premises arrive as drafts. The curator reads the statement, the quoted evidence and the source, then publishes one at a time or sends it back with a note | G1 | There is no action that publishes several |
| FR-28 | Every publish, confirm, rejection, undo, correction and text edit adds an event with the account, the time and the before and after | G1 | Events cannot be edited or deleted from the app |

### Linked reasons

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-29 | Whoever can edit a decision's assumptions can link one to a published premise or unlink it. A new reason can be made from a premise | G2b | A reason has at most one premise, and a decision cannot link the same premise twice |
| FR-30 | A linked reason's state follows the premise. It cannot be set by hand, in the form or through the API. Unlinking keeps the last state and makes it editable | G2b | A request that sets a linked reason to "holds" while the premise is false is refused |
| FR-31 | Linking a premise that is no longer true to a decided decision asks "Link and reopen the decision" or "Link only". On a proposal it links and marks the reason failed | G2b | "Link only" marks the reason failed and acknowledged; the decision is not reopened |
| FR-32 | A reason shows its number, the answer and a link to the public page | G2b | Deleting or replacing a decision does not affect the premise |

### Reopened decisions

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-33 | After the hold, for each decision with a linked reason still marked as holding: the reason becomes failed with the change's sentence; a DECIDED decision gets a reopening; a revision and an activity entry by "Commons" are written | G2b | Given the sweep dies halfway, then the next run finishes and no decision is reopened twice |
| FR-34 | A PROPOSED decision is not reopened. Its reason fails and its author is notified. A replaced or deleted decision is untouched | G2b | Three decisions, one of each: only the first two change |
| FR-35 | The record shows, above everything else: what gave way, when, "Keep it" and "Discuss a replacement". Reasons, rejected options, objections and dissent follow | G2b, G3 | Given two reasons gave way, then both are listed under one marker |
| FR-36 | "Keep it" needs a reason of 1 to 2,000 characters. It closes every open reopening on the decision and marks the failed reasons as acknowledged | G3 | The marker goes in every open tab. History shows who kept it, when and why |
| FR-37 | "Keep it" refuses if the decision changed since the page loaded | G3 | The text typed is kept and the new state is shown |
| FR-38 | "Discuss a replacement" opens the new discussion form with a title and a link to the decision filled in. Nothing is created until it is submitted | G3 | Anyone who can start a discussion can use it |
| FR-39 | Replacing a reopened decision closes the reopening as Replaced | G3 | Needs you no longer lists it |
| FR-40 | If a change is corrected: open reopenings it caused close as Corrected; reasons it failed return to "holds"; the same people are notified. A decision already kept or replaced keeps that outcome, and its owner is told | G2b | A reason someone has since unlinked is not touched |
| FR-41 | If a premise becomes true again, the reason returns to "holds". The decision stays reopened, and says "True again since 3 March" | G2b | "Keep it" then offers "The premise is true again" as text to edit |
| FR-42 | A kept decision reopens again only for a new change | G2b | Later checks of the same state do nothing |

### Everywhere else

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-43 | Needs you lists a reopened decision for its owner; without one, its author; without either (or if they left), the workspace's managers. It ranks just below a requested review | G2b | It goes when the reopening closes, not when it is read |
| FR-44 | One notification per decision, change and person; it follows notification preferences and sits in the "about you" group | G2b | Muted workspaces stay muted |
| FR-45 | Decision lists, the timeline, the graph and search show "Reopened" in words beside Decided. Lists and search can filter by it | G2b | Counts of decided decisions do not change |
| FR-46 | Health gains "Reopened". "Failed assumptions" leaves out acknowledged ones | G2b | A kept decision counts in neither |
| FR-47 | The downloaded ADR and the account export hold the premise number, the answer at that time and the reopenings | G2b | A closed account shows as "Former member" on a "Keep it" |
| FR-48 | `/workspace/[id]/reasons` lists reasons by premise, then private ones, with the decisions resting on each; filter "Gave way" | G2b | It lists only decisions the viewer can read |
| FR-49 | Home shows "What we rely on" for the current workspace: how many reasons are marked as holding, and which gave way | G2b | It says "marked as holding", because a private reason is not checked by anyone |

### Open data and reviewed examples

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-50 | `GET /api/premises/v1/premises` and `/premises/P-0031` answer JSON without a key, from any origin, with an ETag, the licence name and link, and the credit line to use | G4 | No draft, curator, finding detail or count of decisions is in it |
| FR-51 | `/premises` has a block "What we found when we looked": how many projects were read, in how many something was worth acting on, and in how many the fact was already false when the decision was written, with the date and the limits | G5 | The numbers equal the reviewed result file. The line about maintainers gives the number written to and the number of findings they cover |
| FR-52 | Nothing found in a public project is shown, here or anywhere, before the curator has reviewed it. Each example holds who reviewed it and when | G5 | An example without a review fails the build |
| FR-53 | An example describes what was found without naming the project, linking to it or quoting it, until its maintainer has agreed in writing. Then it may name it | G5 | |
| FR-54 | There is no page where a visitor can have a repository checked | G5 | `/premises/check` is a 404 |
| FR-55 | The curator can run the check on a public repository from a terminal. It prints every hit with its file, line, evidence and rule, and says that it is unreviewed | G5 | It writes only to the screen or a file the curator names, and contacts nobody |
| FR-56 | Hits are worded by their evidence: "names", "depends on" or "mentions", never "decided" | G5 | |

## Non-functional requirements

| ID | Requirement | Measure |
| --- | --- | --- |
| NFR-1 | Live by default: reopening, keeping, linking, findings and the curator's count update open pages without a refresh | A two-browser test for each; within 5 seconds |
| NFR-2 | An open public page picks up a confirmed change | Within 90 seconds while visible; no live connection for signed-out visitors |
| NFR-3 | Reopening is repeatable and survives a crash | Test stops the sweep between any two decisions |
| NFR-4 | Reopening 1,000 decisions | Under 4 minutes of sweep time on Neon's free plan |
| NFR-5 | The public pages come from cache | No database read for a cached page |
| NFR-6 | The server asks only the three fixed hosts named in the TDD, and no address comes from a visitor | Unit test |
| NFR-7 | Open data: 60 requests a minute per address | Existing rate limiter |
| NFR-11 | Matching runs in the browser; unsaved text is sent nowhere for it | Test: no request while typing |
| NFR-12 | One match of 5,000 characters against 300 premises takes under 10 ms on a mid-range phone; the list is under 40 KB compressed and loads only with a decision form | Benchmark test; bundle check |
| NFR-13 | A notice appears without moving the cursor, and is announced politely once | axe and keyboard tests |
| NFR-8 | No AI anywhere in this project | No import from `server/ai` |
| NFR-9 | WCAG 2.2 AA; answers never shown by colour alone; 360 px to full width; light and dark | axe and keyboard tests |
| NFR-10 | $0, no new required setting | `PREMISE_CURATORS` unset: everything public works and nothing can be confirmed |

## Permissions

| Action | Visitor | Guest (H7) | Member | Owner of the decision | Manager | Curator |
| --- | --- | --- | --- | --- | --- | --- |
| Read premises, cite, open data, see examples | Yes | Yes | Yes | Yes | Yes | Yes |
| See a reopened marker | No | On decisions shared with them | Yes | Yes | Yes | As their role |
| Link or unlink a reason | No | No | If they can edit assumptions | Yes | Yes | As their role |
| See notices and notes on a record | No | On decisions shared with them | Yes | Yes | Yes | As their role |
| Answer a notice | No | No | If they can edit assumptions | Yes | Yes | As their role |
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
| Notice, ended | "**Node 20 no longer gets security fixes.** It stopped on 30 April 2026. Source: Node.js release schedule. P-0060" |
| Notice, with a successor | "**Distroless no longer publishes Node 22 on Debian 12** since 27 February 2026. The project now lists nodejs22-debian13. Source: Distroless commit 5cd38c1e6. P-0071" |
| Notice, licence | "**Redis is no longer BSD licensed** from version 7.4, since 20 March 2024. Version 7.2 and earlier keep the license. P-0031" |
| Its answers | "Change it" · "Rely on it anyway" · "Not about this" |
| The note | "Why is it still right to rely on this?" · "Save" |
| After relying | "No longer true, and relied on anyway. Maya Okafor: the customer's machines only run Node 20." |
| On a record | "Check before you finalize" |
| Nothing matches | Nothing is shown |
| Examples | "We read 20 public projects that write down their decisions. In 5 we found something worth acting on. In 2 of those, a decision relied on software that had already been dropped when it was written. This is our own reading. On 1 January 2027 we wrote to four maintainers, about four of the five findings." (5 and 2 approved by the author) |

## Out of scope

AI matching; private sources; voting; a comment scanner; writing to repositories; messages sent to maintainers by the product; a self-serve repository check; checking decisions that already exist; notices in discussions, comments and pages before a proposal; reopening by hand; withdrawing a premise; following a premise without a decision; more check kinds; translations.

## Traceability

| PRD goal | Requirements |
| --- | --- |
| G1 | FR-1 to FR-5, FR-8 to FR-28, FR-63, FR-72 |
| G2 | FR-57 to FR-63, FR-65 to FR-72 |
| G2b | FR-7, FR-29 to FR-35, FR-40 to FR-49, FR-57, FR-64 |
| G3 | FR-35 to FR-39 |
| G4 | FR-3, FR-4, FR-6, FR-50 |
| G5 | FR-51 to FR-56 |
| G6 | NFR-10 |
