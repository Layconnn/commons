# PRD: Public Premises

Status: first release approved for building by the author, 2027-01-01, starting with A1, A3 and A13a; the rest is a draft for review · Issue #457. The name, the address, the curator and the data licence were settled by the author on 2027-01-01. Changed the same day after the 20-repository test (see "What the test showed"): checking a decision while it is written is now the main feature, and the public repository check is a demonstration. FRD and TDD in this folder. Companion project: `2027-01-01-arch-redesign` (the new look). Either can ship without the other.

Engineering decisions rest on public facts: "Redis is BSD licensed", "Node 18 gets security fixes". Those facts change, and nobody tells the decision. Often they have already changed when the decision is written.

Public Premises is a numbered public register of such facts. **When someone writes a decision, Commons says at once if something they rely on is no longer true**, with the date and the source. After that it keeps watching: each fact is checked daily against its source, a person confirms any change, and every decision resting on it reopens, with the reasons, the objections and the rejected options on top.

The source of this project is the author's brief of 1 January 2027 and five mock-ups (landing, premise page, Home, decision record, discussion).

## Problem

- Decisions are written on facts that are already out of date. In our test, both decision records worth acting on were like this: the software had been dropped three weeks and five months before the record was written.
- A decision records its reasons once. H2 added assumptions and revisit dates, but a person has to remember to look, usually months later.
- Many teams rely on the same few public facts and each one discovers a change alone, or does not.
- "Why do we still use this?" has an answer in Commons. "Is that answer still true?" does not.
- People who do not use Commons have no reason to visit it. A public, citable register gives them one.

## Goals

- **G1.** A public register where every premise has a source, a checked date and a history, and no answer moves without a person's confirmation.
- **G2.** A person writing a decision learns, before they finish, that something they rely on is no longer true. It is advice, and never stops them.
- **G2b.** A decision can rest on a public premise, and reopens when the premise stops being true.
- **G3.** A reopened decision is easy to close: keep it with a reason, or replace it.
- **G4.** Anyone can cite a premise, read it without an account, and take the data under an open licence.
- **G5.** A visitor can see what the register finds, in examples that a person has reviewed.
- **G6.** $0: free tiers only, no new required secret.

**Non-goals:** matching premises by AI; a dependency scanner; a self-serve repository check; private data sources; voting; comments on public premises; writing to anyone's repository; a scanner for comments in code; a separate domain.

## Users and jobs

| Who | Job |
| --- | --- |
| Decision owner | Learn that a reason gave way, see why we chose this, then keep or replace it. |
| Anyone writing a decision | Find out now that a fact has changed; change the decision, or rely on it anyway and say why. |
| Visitor | Look up a fact, cite its number, see real examples. |
| Curator (at first, the author) | Publish premises, say whether a change a check found is real, undo a mistake. |

## Scope

| # | Feature | What ships | Goal |
| --- | --- | --- | --- |
| 1 | Checked while you write | Reasons in the proposal form, and a notice beside any reason or field that relies on a premise that is no longer true: what, since when, the source, and three answers | G2 |
| 2 | The register | `/premises` and one page per premise (`/premises/P-0031`): answer, statement, what changed, when it still holds, source, last checked, history | G1, G4 |
| 3 | The curator's screen | Publishing premises; one finding at a time in plain language, with two actions; undo; every step recorded | G1 |
| 4 | Linked reasons | Attach a premise to a reason; its state then follows the premise | G2b |
| 5 | Daily checks | Four kinds: repository licence, end of support date, package deprecated, repository archived | G1 |
| 6 | Reopened decisions | A marker with the cause, on the record, Home, lists, search, health, graph and timeline; "Keep it" with a reason, or replace | G2b, G3 |
| 7 | Reviewed examples | On `/premises`: what we found in public projects, each result read by a person first. The command that finds them runs only in the curator's terminal | G5 |
| 8 | Reasons page | What this workspace's decisions rest on, and what gave way | G2b |
| 9 | Open data | JSON endpoint, licence named in every response | G4 |

**First launch: 1 to 4.** It needs no daily checks, because it publishes only premises that are already no longer true, and those do not change day by day. **Second: 5 and 6**, the watching. Premises that are still true are published only once their daily check runs. 7 can join either. 8 and 9 are cut first.

## Checked while you write

Someone proposes: "Run the new service on Node 20, because it still gets security fixes." Under the reason appears:

> **Node 20 no longer gets security fixes.** It stopped on 30 April 2026. Source: Node.js release schedule. P-0060
>
> Change it · Rely on it anyway · Not about this

- **Change it** puts the cursor back in the text.
- **Rely on it anyway** asks for one line saying why. The line is kept with the decision, so the next reader knows it was a choice.
- **Not about this** hides it for this decision, and tells the curator that the match was wrong.
- Ignoring it is allowed. Nothing is blocked, now or at finalizing.

Commons matches by fixed rules, in the person's browser. It uses no AI, and the text goes nowhere until the decision is saved. It shows only answers that the curator has confirmed. When nothing matches it says nothing, because "all good" would be a claim we can't make.

| Where a decision is written | How the notice appears | Ships |
| --- | --- | --- |
| Proposal form, from a discussion, comment, message or page | Beside the reason or field, as they type | First |
| The same form filled by an AI draft | The same, as soon as the draft is in the form | First |
| Editing a decision or its reasons | The same | First |
| Poll turned into a decision | In that dialog | First |
| `/decide`, and lines proposed from meeting notes | There is no form, so on the new record: "Check before you finalize" | First |
| Finalizing, from anywhere | Unanswered notices are listed in the dialog | First |
| Public API (H7) | In the response, and on the record | With H7's API row |
| Imports (H7) | H7 imports pages, databases and tasks, never decisions. A decision proposed from an imported page uses the form | Nothing to build |

## The promise: how an answer changes

This is the product. Everything else can be rough; this cannot.

1. A check reads the source. It has three outcomes: **unchanged**, **different** or **unreadable**.
2. "Different" is read again before it counts. Then it becomes a **finding** for the curator. The answer does not change. The public page says that a check found a change and a person is looking at it.
3. "Unreadable" (a timeout, a 404, a rename, an unexpected format) changes nothing, ever. After 7 days without a readable check the page says so.
4. The curator opens the source and presses **Confirm** or **Not a real change**.
5. A confirmed answer is public at once. Decisions reopen after a hold of **10 minutes**, so a slip can be undone before it reaches anyone.
6. A mistake found later is corrected in the open: the wrong entry stays in the history marked "Corrected", reopenings it caused close by themselves, and owners are told.

## What confirming means

A computer can see that a page changed. It cannot be trusted to say what the change means. So when a check notices something, the curator gets a card on Home (and a push on devices where push is on) and is asked one question: **is this real?**

For example, a check notices that the licence file in the Redis repository is not the one it saw yesterday. The screen shows:

- **What we thought was true:** "Redis is released under the BSD licence." Answer today: **Still true**.
- **What changed:** "The licence file in redis/redis is different from the one we last accepted."
- **See for yourself:** a button that opens the source.
- **If you confirm:** the answer becomes **No longer true**, and **7 decisions in 3 workspaces will reopen in 10 minutes**.
- Two buttons: **Confirm** and **Not a real change**.

The curator reads the source and answers. If it is only a corrected typo, "Not a real change" keeps the answer and nobody is disturbed. If it is real, "Confirm" updates the public page and, 10 minutes later, tells the teams. "Undo" stays on the screen during those 10 minutes.

The screen works on a phone and takes under a minute. It fills in the date and a suggested sentence, so the curator corrects words and does not write from nothing.

## Decisions taken

| Question | Decision | Why |
| --- | --- | --- |
| Main feature | **Checking while a decision is written, then watching.** Approved by the author after the test | Both records worth acting on were already out of date when written |
| Public repository check | **A demonstration with reviewed results.** Approved by the author. No page where a visitor pastes a repository | Half of the raw hits were false. Free tools already cover much of the rest |
| Which facts first | **End of support, and archived or retired software; licences after.** Approved by the author | No licence change was worth acting on |
| Block or advise | Advise | The person may know better, and old software is sometimes chosen on purpose |
| Name | **Public Premises**. Settled by the author | Kept in one constant |
| Address | **`/premises` on the existing domain**. Settled by the author | No cost, no DNS |
| Who confirms | **The author, at first**. Settled by the author | One careful person is enough for the first register |
| How a curator is named | Account ids in the environment variable `PREMISE_CURATORS`, with two-step sign-in on. Separate from every workspace role | No workspace owner should be able to change a public fact |
| What holds the answer | The database. Premise text is written in files in the repository and imported as drafts | Agents merge pull requests here, so a merged file is not a human confirmation. Only a signed-in curator can publish or confirm |
| "Reopened" | A marker on a decided decision, not a new status | The decision was made and stays made. History is not rewritten, and every filter that reads "Decided" keeps working |
| Who decides after reopening | The decision's owner; without one, its author; managers can also act | The people who can record a revisit today |
| True again | The reason returns to "holds"; the decision stays reopened until a person acts | The team should still see what happened |
| Open data licence | **CC BY 4.0**. Settled by the author | It asks for credit, which spreads the register, and it covers database rights ([section 4](https://creativecommons.org/licenses/by/4.0/legalcode.en)). CC0 gives up credit; ODbL makes people share derived databases, which discourages use |
| Reliance counts | Never public. The curator sees totals, without names | "12 teams rely on P-0031" could reveal a team |
| Checks run from | GitHub Actions calling a protected route, as every sweep here does | The pattern exists and is free |

## What the mock-ups say that we change

| Mock-up | Ships as | Reason |
| --- | --- | --- |
| "Commons opens an issue that points at the line" | "Put the number where the code is. Anyone who reads it can look up whether it still holds." | We do not write to repositories |
| "Thousands of teams…" | "Other teams rest decisions on the same facts." | We cannot support a number |
| "You run 7.2, which is still BSD" | "Redis 7.2 and earlier stay under BSD." | Commons does not know what a team runs |
| "Maintained by people, like a dictionary" | "A person confirms every change." | One curator today |
| The box where a visitor pastes a repository | Three numbers from our test, and a link to the register | Results need a person before anyone sees them |
| Named people and teams in the landing story | Same, labelled "Example" | They are invented |

## The first premises

- The bar: one verifiable sentence, true or false on a date; a primary source (the project's own release schedule, notice, registry entry or licence file); the day it changed; what still holds; what to use instead, when the project names it; the words that match it, tested against the test's false positives.
- **Order:** (1) end-of-support dates for runtimes, databases and systems; (2) archived or retired software that names a successor; (3) images and bundles that endoflife.date does not cover, such as distroless images per Debian release and Redis Stack; (4) licences.
- **Facts change back.** Elasticsearch left open source licences in 2021 and added AGPLv3 in 2024. A premise keeps every turn in its history, and its answer is today's.
- An archive alone is not enough. Finished libraries and projects that moved elsewhere are not "dropped": a premise needs a notice, a deprecation or an advisory as well.
- Each is written by one agent, then checked by a second from the source alone, then published by the curator one at a time. There is no "publish all".
- Target 100. **The curator's reading is the limit.** We launch with however many pass, and the page states the real count. Thirty good ones are enough.
- The first twenty are in the TDD.

## What the test showed

On 1 January 2027 an agent checked 20 public projects that keep decision records, by hand and with simple rules. They were drawn at random from 142 active ones, with limits per language and owner. It scanned 1,341 records and 698 other files.

| Result | Count |
| --- | --- |
| Projects with something the tester judged worth acting on | 5 of 20 * |
| Of those, involving a decision record | 2 * |
| Raw hits by the rules | 59: 5 worth acting on *, 1 withdrawn *, 16 true but small, 8 already known, 29 false |
| Licence changes worth acting on | 0 |
| Decision records where the fact was already false on the day of writing | 2 of 2 * |

\* Changed on 2027-01-01 from 6, 3 and 3 of 3. **The new numbers await the author's OK.**

**One finding was withdrawn.** The test reported that Earmark, an Elixir package, is no longer maintained. Release 1.4.49 carries that mark on Hex. But its author published 1.4.50 on 24 November 2026 without the mark, while the repository stays archived. The sources contradict each other, so we can't say it is true. It was found while the first premises were being written, by reading the source again: the rule that every premise is checked twice did its job.

**What it means.** Watching old decisions in public projects finds little, because records rarely state such facts. Checking at the moment of writing would have caught both.

**What it does not show:**

- The brief's bar was five maintainers saying they learned something they would act on. Four maintainers were written to on 2027-01-01, about four of the five findings, and no reply is counted here. The bar is neither passed nor failed. Five is one tester's judgement, and with four messages the bar of five can't be met by this test alone.
- Two records is a very small number. Only one of them gives the changed fact as a reason; the other only names the software. In that one, a person had to read the record: the simple rules missed it.
- The sample was limited to projects created before 2026, so the rate for all projects is probably lower.
- Free tools already report two of the five. They were not running there.
- It tested public projects, not teams using Commons. Whether notices help people writing decisions is measured after launch (see "Success measures").

**Next.** A **maintainer** is a person who looks after an open source project. With the author's approval, four maintainers were written to on 2027-01-01, for four of the five remaining findings. **No other agent contacts anyone**, and the product never does. Their replies decide whether a self-serve check is ever built.

## Free plan limits checked (2027-01-01)

| Service | Limit | Use |
| --- | --- | --- |
| GitHub REST, no credentials | 60 requests an hour per address | Fallback only |
| GitHub REST, OAuth app client id and secret, public data | 5,000 an hour per app ([docs](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)) | Daily checks about 100. The curator's command uses their own GitHub sign-in |
| GitHub Actions schedule | Shortest interval 5 minutes, can be delayed, default branch only, disabled after 60 days without activity in a public repository ([docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)) | Every 10 minutes |
| npm registry | We did not look up a published limit | About 20 requests a day |

The client id and secret are the ones already used for GitHub sign-in. Without them checks still run, slowly.

## Success measures

- No answer ever changes without a confirmation entry holding a curator, a source and a date. Enforced by the service and a test.
- Notices are right: of those people answer, under one in five is "Not about this". Above that for any premise, the curator is shown its matching words to correct.
- In the first month, at least one decision in Commons is changed before it is finalized because of a notice. If none is after 50 decisions, reconsider the feature.
- Typing in the proposal form is not slowed: a match takes under 10 ms.
- The curator can settle a finding on a phone in under a minute.
- From confirmation to every affected decision reopened: about 25 minutes for 1,000 decisions when GitHub runs the schedule on time.
- A reopened decision can be kept, or sent to a replacement discussion, in under a minute on a phone.
- At least 30 premises published at launch, each read by two agents and one person.
- No result about a public project is shown before a person has reviewed it. The author approved showing the test's totals on 2027-01-01; the corrected totals await the author's OK.

## Risks

| Risk | Answer |
| --- | --- |
| Notices that are wrong make people ignore the right ones | Exact names and versions only; silent when unsure; at most three at once; "Not about this" is counted for each premise |
| Strict rules miss real cases | Accepted. Linking a premise by hand always works, and every record helps the word lists |
| Naming a project in public embarrasses its maintainers | Our pages name no project until its maintainer agrees. A message posted in a project's own tracker is public, so a reader could still connect the two |
| A wrong answer | Two reads, a person, a 10-minute hold, public correction |
| The curator is away | Findings wait, and the page says so. A second curator is one more id in the variable |
| Upkeep | Four check kinds only; no premise without one while it holds |
| A licence file changes without the licence changing (a year, a typo) | The curator presses "Not a real change"; the new file becomes the one we compare with |
| A project moves its licence file | The check is unreadable, never "unchanged" |
| One change reopens many decisions | One notification per decision and person |

Nothing is open for the author.
