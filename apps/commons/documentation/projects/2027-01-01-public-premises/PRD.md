# PRD: Public Premises

Status: draft for the author's review, 2027-01-01 · Issue #457. The name, the address and the curator were settled by the author on 2027-01-01. FRD and TDD in this folder. Companion project: `2027-01-01-arch-redesign` (the new look). Either can ship without the other.

Engineering decisions rest on public facts: "Redis is BSD licensed", "Node 18 gets security fixes". Those facts change, and nobody tells the decision. Public Premises is a numbered public register of such facts. Commons checks each one daily against its source. When a source changes, a person confirms it, and every decision resting on that fact reopens, with the reasons, the objections and the rejected options on top.

The source of this project is the author's brief of 1 January 2027 and five mock-ups (landing, premise page, Home, decision record, discussion).

## Problem

- A decision records its reasons once. H2 added assumptions and revisit dates, but a person has to remember to look, usually months later.
- Many teams rely on the same few public facts and each one discovers a change alone, or does not.
- "Why do we still use this?" has an answer in Commons. "Is that answer still true?" does not.
- People who do not use Commons have no reason to visit it. A public, citable register gives them one.

## Goals

- **G1.** A public register where every premise has a source, a checked date and a history, and no answer moves without a person's confirmation.
- **G2.** A decision can rest on a public premise, and reopens when the premise stops being true.
- **G3.** A reopened decision is easy to close: keep it with a reason, or replace it.
- **G4.** Anyone can cite a premise, read it without an account, and take the data under an open licence.
- **G5.** Anyone can check a public repository against the register without an account.
- **G6.** $0: free tiers only, no new required secret.

**Non-goals:** matching premises by AI; private data sources; voting; comments on public premises; writing to anyone's repository; a scanner for comments in code; a separate domain.

## Users and jobs

| Who | Job |
| --- | --- |
| Decision owner | Learn that a reason gave way, see why we chose this, then keep or replace it. |
| Team member | Link a reason to a public premise while writing a decision. |
| Visitor | Look up a fact, cite its number, check a repository. |
| Curator (at first, the author) | Publish premises, say whether a change a check found is real, undo a mistake. |

## Scope

| # | Feature | What ships | Goal |
| --- | --- | --- | --- |
| 1 | The register | `/premises` and one page per premise (`/premises/P-0031`): answer, statement, why it matters, what changed, when it still holds, source, last checked, history | G1, G4 |
| 2 | Daily checks | Four kinds: repository licence, end of support date, package deprecated, repository archived | G1 |
| 3 | The curator's screen | One finding at a time in plain language, with two actions; publishing new premises; undo; every step recorded | G1 |
| 4 | Linked reasons | Attach a premise to a decision's assumption; its state then follows the premise | G2 |
| 5 | Reopened decisions | A marker with the cause, on the record, Home, lists, search, health, graph and timeline; "Keep it" with a reason, or replace | G2, G3 |
| 6 | Reasons page | What this workspace's decisions rest on, and what gave way | G2 |
| 7 | Open data | JSON endpoint, licence named in every response | G4 |
| 8 | Repository check | Paste a public GitHub repository, see which facts it depends on or mentions are no longer true | G5 |

If time runs out, features 1 to 5 are the launchable subset. Feature 8 stands alone and can launch before or after it. Features 6 and 7 are cut first.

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
| Name | **Public Premises**. Settled by the author | Kept in one constant |
| Address | **`/premises` on the existing domain**. Settled by the author | No cost, no DNS |
| Who confirms | **The author, at first**. Settled by the author | One careful person is enough for the first register |
| How a curator is named | Account ids in the environment variable `PREMISE_CURATORS`, with two-step sign-in on. Separate from every workspace role | No workspace owner should be able to change a public fact |
| What holds the answer | The database. Premise text is written in files in the repository and imported as drafts | Agents merge pull requests here, so a merged file is not a human confirmation. Only a signed-in curator can publish or confirm |
| "Reopened" | A marker on a decided decision, not a new status | The decision was made and stays made. History is not rewritten, and every filter that reads "Decided" keeps working |
| Who decides after reopening | The decision's owner; without one, its author; managers can also act | The people who can record a revisit today |
| True again | The reason returns to "holds"; the decision stays reopened until a person acts | The team should still see what happened |
| Open data licence | **CC BY 4.0** (recommended; the author has not confirmed it) | It asks for credit, which spreads the register, and it covers database rights ([section 4](https://creativecommons.org/licenses/by/4.0/legalcode.en)). CC0 gives up credit; ODbL makes people share derived databases, which discourages use |
| Reliance counts | Never public. The curator sees totals, without names | "12 teams rely on P-0031" could reveal a team |
| Checks run from | GitHub Actions calling a protected route, as every sweep here does | The pattern exists and is free |

## What the mock-ups say that we change

| Mock-up | Ships as | Reason |
| --- | --- | --- |
| "Commons opens an issue that points at the line" | "Put the number where the code is. Anyone who reads it can look up whether it still holds." | We do not write to repositories |
| "Thousands of teams…" | "Other teams rest decisions on the same facts." | We cannot support a number |
| "You run 7.2, which is still BSD" | "Redis 7.2 and earlier stay under BSD." | Commons does not know what a team runs |
| "Maintained by people, like a dictionary" | "A person confirms every change." | One curator today |
| "See which of its reasons already gave way" | "See which facts it depends on or mentions are no longer true." | A file that mentions Redis is not a decision |
| Named people and teams in the landing story | Same, labelled "Example" | They are invented |

## The first premises

- The bar: one verifiable sentence, true or false on a date; a primary source (the project's own licence file, release schedule, registry or announcement); the day it changed, if it did; what still holds; what to do if you relied on it; one of the four checks.
- Each is written by one agent, then checked by a second from the source alone, then published by the curator one at a time. There is no "publish all".
- Target 100. **The curator's reading is the limit.** We launch with however many pass, and the page states the real count. Thirty good ones are enough to launch.
- The first ten are in the TDD, with the sources checked for this document.

## Test before building more

The question is whether the repository check tells people anything useful. A **maintainer** is a person who looks after an open source project.

1. Pick 20 public projects that keep their decisions in their repository.
2. Run the check on each.
3. The author sends each project's maintainers their result and asks: "Did this tell you something you would act on?"
4. Five or more say yes: keep building. Fewer than five: change the idea before building more.

The matching code is the first thing built, so steps 1 and 2 can run from the command line before the page exists. No agent contacts maintainers.

## Free plan limits checked (2027-01-01)

| Service | Limit | Use |
| --- | --- | --- |
| GitHub REST, no credentials | 60 requests an hour per address | Fallback only. About one repository check an hour |
| GitHub REST, OAuth app client id and secret, public data | 5,000 an hour per app ([docs](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)) | Daily checks about 100; each repository check at most 32; capped at 120 uncached checks an hour (3,840) |
| GitHub Actions schedule | Shortest interval 5 minutes, can be delayed, default branch only, disabled after 60 days without activity in a public repository ([docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)) | Every 10 minutes |
| npm registry | We did not look up a published limit | About 20 requests a day |

The client id and secret are the ones already used for GitHub sign-in. Without them checks still run, slowly, and the repository check says it is busy sooner.

## Success measures

- No answer ever changes without a confirmation entry holding a curator, a source and a date. Enforced by the service and a test.
- The curator can settle a finding on a phone in under a minute.
- From confirmation to every affected decision reopened: about 25 minutes for 1,000 decisions when GitHub runs the schedule on time.
- A reopened decision can be kept, or sent to a replacement discussion, in under a minute on a phone.
- A repository check answers in under 10 seconds, and never says a repository decided something.
- At least 30 premises published at launch, each read by two agents and one person.
- The 20-project test has run, and its result decides what comes next.

## Risks

| Risk | Answer |
| --- | --- |
| A wrong answer | Two reads, a person, a 10-minute hold, public correction |
| The curator is away | Findings wait, and the page says so. A second curator is one more id in the variable |
| Upkeep | Four check kinds only; no premise without one while it holds |
| A licence file changes without the licence changing (a year, a typo) | The curator presses "Not a real change"; the new file becomes the one we compare with |
| A project moves its licence file | The check is unreadable, never "unchanged" |
| One change reopens many decisions | One notification per decision and person |

**Open, for the author:** the open data licence (proposed: CC BY 4.0).
