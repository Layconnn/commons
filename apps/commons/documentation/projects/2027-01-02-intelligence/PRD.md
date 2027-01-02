# PRD: Intelligence (Horizon 6)

Status: approved for build 2026-12-31 (decisions taken under the author's delegation) · Horizon 6 · Issue #408. FRD and TDD in this folder.

This is the fifth project written under the per-horizon process agreed on 2026-12-15: one PRD, one FRD and one TDD for the whole horizon (see "December 2026 plan" in `ROADMAP-commons.md`). H6 is built by 2 January 2027 by about eight agents working in parallel, so the TDD's delivery plan is shaped for that. Each feature still ships as its own issue and pull request into `dev`.

## Problem

Since H1 to H5, Commons holds a team's whole record: discussions, decisions with their reasons and dissent, channels, pages and (with H5) the work that delivers them. The record is complete, but reading it is still a person's job:

- **Coming back costs an hour.** After two days off, a member scrolls through channels, discussions, pages and decisions one by one to learn what changed. Notifications say that something happened, not what it means.
- **Questions go to people, not the record.** "Did we decide to drop SAML?" or "Why are we on Postgres for search?" is asked in a channel and answered from memory, often wrongly, even though the answer and its reasons are written down in Commons.
- **Turning a long thread into a decision is tedious.** Fifty replies hold the options, the arguments and who disagreed; somebody has to read all of it to fill in the decision form, so the decision is often never recorded.
- **Teams decide the same thing twice, or the opposite thing.** A new proposal can repeat a decision from three months ago, or quietly contradict it, and nobody notices until the work collides.
- **The digest lists, it does not tell.** The daily email counts new discussions and replies; it cannot say "the team agreed to move billing to Stripe; Ada disagreed on timing".

General assistants (Notion AI, Slack AI) summarize text. They do not know what a decision is, who made it, whether it was replaced, or who disagreed. Commons does, and H6 uses that.

The H6 gate says it plainly: people use the brief instead of scrolling back.

## Goals and non-goals

Goals:

1. **Catch me up**: one brief per workspace of what changed since your last visit (or the last day, three days or week) across decisions, discussions, channels you are in and pages, with what needs you first. Every line cites the items it came from. Without AI the same changes show as a grouped, linked list.
2. **Ask the workspace**: ask a question in plain language and get a short answer that cites its sources with links, **grounded in decisions first** (who decided what, when, why, with dissent, and whether it was replaced). When the record does not answer, Commons says so and does not guess. Asks can be scoped to the workspace, a decision, a page or a channel.
3. **Draft a decision**: from a discussion, a message thread or a page (or a selection in it), Commons drafts the decision form (question, proposed outcome, rationale, alternatives, follow-ups, open questions and the disagreement it found), each field citing the replies it came from. The person edits and proposes; Commons never creates a decision on its own.
4. **Duplicate and contradiction checks**: while a decision is written, similar existing decisions show as you type (no AI needed); when it is proposed or finalized, Commons checks it against existing decisions and says plainly when it **repeats** or **contradicts** one, quoting both, with one-click "Link as conflicts with", "Replace that decision" or "Propose anyway". The owner of the earlier decision is told.
5. **Smart digest**: the daily email opens with "In brief": a few cited sentences per workspace about what was decided and argued in the last day, built once per workspace from content every member can read.
6. **Trust and control**: every AI answer cites its sources and links to them; it only ever reads what the asking person can read; a manager turns AI on or off per workspace; each member can hide AI features; Commons logs no prompt content and never trains on anyone's data; quotas keep the free model tier from running out; and every feature has a clear "AI isn't available" state while everything else keeps working.
7. Everything **updates live** without a refresh, works on phone, tablet and desktop in light and dark, meets WCAG 2.2 AA, and is covered by export and erasure.

Non-goals:

- **Not a chatbot.** No open-ended chat, no general knowledge, no writing help unrelated to the record, no "write my page" in the editor, no image or voice features.
- No AI that changes data on its own: AI never creates, edits, finalizes or links a decision, task or page without a person pressing the button.
- No agents and no tool calls in H6: one model call per request, with the sources Commons chose.
- No embeddings or vector search in H6 (see "Retrieval" below); no fine-tuning; no paid model.
- No AI in automations (H5) or in notifications other than the conflict notice and the digest.
- No AI answers for people outside the workspace; no public sharing of answers.

## Users and jobs

- **A member back from leave** wants to open a workspace and read one page that says what was decided, what is being argued, and what needs them, with links to check anything that matters.
- **A new member** wants to ask "why do we use Postgres for search?" and get the decision, its reasons, who disagreed and whether it still stands, instead of interrupting a teammate.
- **A facilitator** wants to turn a long discussion or a channel thread into a proposed decision in a minute, with the options and the dissent captured faithfully.
- **A decision owner** wants to be told when someone proposes something that repeats or contradicts their decision, before the work collides.
- **A lead** wants the morning email to say what the team agreed and argued yesterday, in three sentences.
- **A workspace manager** wants to decide whether AI is used at all, to know exactly what is sent to the model and under which terms, and to turn it off in one click.
- **A privacy-minded member** wants to hide AI features for themselves and know that AI never reads a private channel, direct message or private page it should not.
- **A keyboard or screen-reader user** wants answers announced when ready, citations reachable and named, and every AI action usable without a pointer.
- **The author, operating Commons**, wants it to stay at $0 on Google AI Studio's free tier, to keep every non-AI feature working when the key is absent (CI and Preview have none), and to test AI features deterministically.

## Scope

The five features plus their foundation, each a group of rows in the FRD:

| # | Feature | What ships |
| --- | --- | --- |
| 0 | Foundation and control | The model behind one config place (AI SDK + Google provider, Gemini Flash-Lite on the free tier); availability states; the workspace **Intelligence** settings (off by default; a manager turns it on after reading what is sent and under which terms); a member's "Show AI features" and "AI summary in my digest" preferences; per-user, per-workspace and app-wide quotas with a clear "limit reached" state; a usage panel for managers; feedback on every answer (helpful or not, with a reason); a content-free usage log; a deterministic fake model for tests. |
| 1 | Catch me up | Visits tracked per member and workspace; **Catch me up** on Home and in the workspace header: what needs you (deterministic), then an AI brief in sections (Decisions, Discussions, Channels, Pages) with cited lines, over changes since the last visit or a chosen window; the deterministic **What changed** list behind it (and instead of it when AI is off); "Mark as caught up"; the brief notices new changes live ("4 new things since this brief") without spending quota. |
| 2 | Ask the workspace | An **Ask** page and Cmd-K entry ("Ask Commons…"); scoped asks from a decision ("Ask about this decision"), a page and a channel; retrieval with PostgreSQL full-text search over only what the asker can read; answers as short cited paragraphs with numbered citations, **decision cards** (status, owner, decided date, reasons, dissent count, replaced by) and a source list; "Commons doesn't have a record of that" when the sources do not answer, with "Search instead" and "Ask the team" (start a discussion with the question); suggested follow-up questions; answers kept for the session only. |
| 3 | Draft a decision | **Draft a decision** on a discussion, on a message (its thread) and on a page (whole page or selected text); a structured draft (question, decision type, proposed outcome, rationale, alternatives, follow-ups, open questions, disagreement) with citations per field; it opens the existing create form prefilled and linked to its source, labelled "Drafted with AI from 23 replies: check it before proposing"; the decision keeps a small "AI-assisted draft" badge. |
| 4 | Duplicate and contradiction checks | **Similar decisions** under the question while writing (lexical, no AI); a **check** when a decision is proposed or finalized that classifies the closest existing decisions as duplicate, contradicts, related or unrelated with a one-sentence reason quoting both; a dialog before proposing when a duplicate or contradiction is found (Open it, Link as conflicts with, Replace it, Propose anyway); a **Checks** panel on the decision record (dismissible, re-run on edit); a notification to the earlier decision's owner when a proposal that contradicts their decision goes ahead; works on lexical similarity alone when AI is off. |
| 5 | Smart digest | One **workspace brief** a day per workspace with AI on, built from content every member can read (decisions, discussions, public channels, workspace pages), cached and shared by all members; the daily email opens with "In brief" per workspace (up to four cited sentences with links); members can turn it off; the digest is unchanged when AI is off or unavailable. |

Across all features:

- **Permissions** are checked on the server for every request (FRD Permissions table). Any member uses AI features in a workspace where AI is on; only managers change the workspace switch.
- **Retrieval reads only what the asker can read**, with the same checks as search (H1 to H4), and on the free model tier never sends private channels, direct or group messages, or private pages at all (see "Model terms" below).
- **Citations or nothing:** an answer, brief, draft field or check verdict without a valid citation to a source Commons sent is dropped before anyone sees it.
- **Rate limits** on every new mutation with the shared limiter, and AI quotas on top.
- **Activity events** only for turning AI on or off in a workspace; AI use itself is not activity.
- **Notifications:** one new kind, a possible conflict with your decision.
- **Live by default:** every new screen updates in all tabs and devices without a refresh; AI output is never regenerated by a live notice (that would spend quota), it is marked out of date with a one-click refresh.
- **Accessibility:** WCAG 2.2 AA in light and dark, phone (390 px), tablet (820 px) and desktop (1440 px).
- **Export and erasure**, **landing pages** (Features, Roadmap, Changelog at release) and **canvas Built boards** for the new screens.

Deferred (January list in the TDD): streaming answers, saved and shared answers, ask history across devices, `/ask` and `/catchup` slash commands, asking across all workspaces at once, hybrid search with embeddings (pgvector), AI over H5 tasks and cycles beyond the slot line, "summarize this channel" and "summarize this page" buttons, meeting-notes summaries, translation, a weekly brief, admin choice of model, per-workspace custom quotas, AI in automations, and an evaluation set run on a schedule.

## The model, and what stays free

The author created a Gemini API key in Google AI Studio (free tier) and stored it in Vercel Production as `GOOGLE_GENERATIVE_AI_API_KEY`, the name the Google provider reads by default.

| Option | Cost | Fit | Verdict |
| --- | --- | --- | --- |
| **Gemini Flash-Lite through the AI SDK (`ai` 7, `@ai-sdk/google` 4) on the AI Studio free tier** | $0 | Fast, good at grounded summarizing and structured output (`Output.object` with zod), the highest free request rate of the Flash family; one call per request | **Chosen** |
| Gemini Flash (non-Lite) on the free tier | $0 | Better reasoning, but about a third of Flash-Lite's free requests per minute | Allowed by changing the one model id; not the default |
| Vercel AI Gateway | Free credits, then paid | Another account and billing path for one provider | Rejected for H6 |
| Neon's AI Gateway | Within Neon plan limits | Ties the model to the database vendor | Rejected for H6 |
| A self-hosted open model | Needs a host with a GPU | Not $0 | Rejected |

The model id lives in one place (`server/ai/config.ts`, default `gemini-flash-lite-latest`, Google's alias for the current free Flash-Lite model, overridable with the optional `AI_MODEL_ID` variable). The AI SDK version is the one current on 31 December 2026 (`ai` 7.1, `@ai-sdk/google` 4.0); the TDD uses its `generateText` with `Output.object` and its `MockLanguageModelV4` for tests.

### Model terms (decided)

Google's terms treat the free tier ("Unpaid Services") differently from paid use: on the free tier Google **may use what is sent to improve its products and human reviewers may read it**; on a paid tier it does not. Commons itself never trains on anyone's data and logs no prompt content, but it cannot promise more than its provider's terms. So:

- **AI is off in every workspace until a manager turns it on**, after a disclosure that says, in plain words, what is sent (only content the asking person can read, and on the free tier only workspace-visible content), to whom (Google's Gemini API) and under which terms (with the free-tier sentence above). The acceptance is recorded with the terms version.
- **On the free tier Commons never sends private channels, direct or group messages, or private pages** to the model, even when the asker can read them. Those sources still appear in the deterministic "What changed" list; they are simply not summarized, and asks say "AI can't read private conversations on this server".
- **A server switch for paid terms:** when the author moves the key to a billed Google Cloud project (the trigger: the first paying customer, as with Vercel Pro), setting `AI_DATA_TERMS=paid` lets AI read everything the asker can read, and the disclosure changes to the paid wording. Managers are asked to accept the new terms again.
- A manager can turn AI off at any time; turning it off stops all AI requests for that workspace at once and deletes its cached AI output.

## Retrieval: full-text search, not embeddings (decided)

Answers are built from sources Commons chooses with PostgreSQL full-text search, the same stored `tsvector` columns and readability rules as H1 to H4 search, with a question-friendly query (any important word may match, ranked) and boosts for decisions, decided status, verified pages and recent items. Decisions arrive as structured cards (question, status, owner, deciders, decided date, outcome, reasons, dissent, replaced by), so the model can say who decided what and whether it still stands.

Neon's free plan does support the `pgvector` extension, but H6 skips embeddings: every embedding call spends the same free-tier quota as answers; embedding the whole record and re-embedding on every edit would use much of a day's free requests; and at test-team scale (thousands of items) full-text search with decision structure finds the right sources. Hybrid search is on the January list for when Commons is on paid terms.

## Why this is better than Notion AI, Slack AI and Linear

| | Notion AI | Slack AI | Linear | Commons H6 |
| --- | --- | --- | --- | --- |
| Knows what a decision is | No (text) | No (messages) | No (issues) | Yes: status, owner, deciders, date, reasons, dissent, replaced by, conflicts |
| "Catch me up" | Per page | Per channel, recaps | Per project updates | One brief across decisions, discussions, channels and pages since your last visit, needs-you first |
| Answers cite sources | Yes | Yes | Partly | Yes, and an answer without a valid citation is never shown |
| Warns about contradicting an earlier decision | No | No | No | Yes, when proposing and finalizing, and tells the earlier owner |
| Drafts a decision from a thread with dissent captured | No | No | No | Yes, field by field with citations |
| Works when AI is off | Partly | Partly | Yes | Every feature has a non-AI version (lists, lexical duplicates) |
| Price | Paid add-on | Paid add-on | Paid tiers | $0 |

## Free plan limits checked (31 December 2026)

| Service | Free limit | H6 use at test-team scale (5 to 10 people, 1 to 3 workspaces) | Headroom |
| --- | --- | --- | --- |
| Gemini API free tier (AI Studio) | Per Google project: about 15 requests a minute for Flash-Lite and 5 for Flash (published); tokens a minute and requests a day are shown per project in AI Studio's rate-limit page, not published | About 50 to 200 model calls a day (asks, briefs, drafts, checks, one digest brief per workspace); Commons caps itself below the limits (TDD, Quotas) | Fine with caps; the author confirms the daily figure in AI Studio and sets it in one constant |
| Vercel Hobby | Function invocations and duration within Hobby limits | One invocation per AI request, 2 to 10 seconds each (most of it waiting on the model) | Fine at test-team scale |
| Neon (usage log, cache, checks, visits) | 0.5 GB storage | Under 10 MB a year: usage rows (no content) pruned after 90 days, cached output pruned after a day, checks per decision | Very large |
| Ably (live updates) | 6 million messages a month | Content-free notices for settings, checks and visit changes: under 20,000 a month | Comfortable alongside H3 to H5 |
| Upstash Redis (rate limits and quotas) | 500,000 commands a month | About 20,000 extra commands a month | Comfortable |
| npm packages | — | `ai` (Apache 2.0) and `@ai-sdk/google` (Apache 2.0) | $0 |

New setup for the author: **none required** (the key is already in Vercel Production). Optional: `AI_MODEL_ID` to pick another free model, and `AI_DATA_TERMS=paid` only after moving the key to a billed project. Preview and CI have no key and run with AI unavailable (CI's AI tests use the fake model).

## Success measures

- A member away for two days opens a workspace and sees Catch me up with what needs them, then a brief whose every line links to the decision, discussion, channel message or page it came from, in under 8 seconds; with AI off, the same changes show as a linked list instantly. Checked by real-database and browser tests with the fake model.
- Asking "why do we use Postgres for search?" in a seeded workspace returns an answer citing the decision first, naming its owner, decided date, reasons and the one dissent, and saying it replaced an earlier decision; asking something the record does not cover returns "Commons doesn't have a record of that" with no invented answer (fake model and validator tests; a manual check with the real model before release).
- A member who cannot read a private page or private channel never gets it as a source, in any feature, on any terms (real-database tests per source type); on free terms no private conversation or private page text reaches the model at all (a test asserts the prompt).
- Drafting from a seeded 40-reply discussion opens the create form with every field filled and cited, including the recorded disagreement; nothing is created until the person proposes.
- Proposing a decision that contradicts a decided one shows the check dialog with both quoted; choosing "Link as conflicts with" creates an H2 `CONFLICTS_WITH` link; going ahead notifies the earlier owner once.
- The digest email for a workspace with AI on has an "In brief" section with linked sentences, and the model was called once for that workspace that day, however many members it has.
- With no key (CI and Preview), every non-AI feature passes its tests and AI surfaces show "AI isn't available on this server" without errors.
- Quotas hold: the 41st AI request of a member's day, or any request beyond the app-wide cap, gets the "limit reached" state, and a Gemini 429 shows "AI is busy" without an error page (tests).
- No prompt, source text or answer appears in logs or error reports (a test spies on `captureError` and the console).
- New screens pass WCAG 2.2 AA in light and dark (the existing automated check) at phone, tablet and desktop widths.
- Running cost stays $0.

## Constraints

- **Budget:** $0. Two new open-source packages (`ai`, `@ai-sdk/google`, both Apache 2.0). No vector database, no queue, no paid model.
- **Privacy:** only content the asker can read, minus private sources on free terms; no prompt content in logs, error reports or analytics; AI SDK telemetry off; cached AI output kept at most 24 hours (the digest brief until the next day's) and deleted when AI is turned off, on leaving the workspace and on erasure; the usage log stores counts and outcomes, never text.
- **Live updates stay content-free:** notices carry ids, never text.
- **Data:** one additive migration (`20270103_intelligence`) after H5's `20270102_work`. Production migrations go through `migrate-production.yml` with the author's approval.
- **Permissions:** today's workspace roles. Members use AI where it is on; managers switch it.
- **Accessibility:** WCAG 2.2 AA; answers announced politely when ready; citations are named links.
- **Process:** one issue and pull request per TDD row into `dev`, merged when all checks pass; live updates tested in each pull request.

## Risks and open questions

Product decisions were delegated by the author and are recorded here as **decided**.

- **Schedule (risk).** Five features plus a foundation in one build day across about eight agents. Row 1 lands the schema, the AI core (model, guardrails, quotas, usage log, citation validation, retrieval, fake model), stubs, live rules and slot lists first, so the other rows own separate files. What does not fit goes to the January list.
- **Depends on H5 row 1 only for ordering (risk).** H6 reads nothing H5 adds except decision numbers when present ("Decision 7"; otherwise the question). Its migration is named after H5's so they apply in order. H5 tasks join retrieval and Catch me up through one slot line each, filled once H5 row 2 has merged.
- **Free-tier terms (decided).** See "Model terms": off by default, disclosure and acceptance, no private sources on free terms, `AI_DATA_TERMS=paid` after billing.
- **Free-tier limits are low and partly unpublished (risk).** Commons caps itself: 40 AI requests per member per day and 6 a minute, 200 per workspace per day, and an app-wide cap of 12 a minute and a daily figure set in one constant (default 500) that the author checks against AI Studio. Results are cached (asks 15 minutes, briefs until new changes or 6 hours, digest briefs a day, checks per decision version). A 429 from Google pauses AI app-wide for the time Google asks.
- **Citations or nothing (decided).** The model returns structured output where every paragraph, bullet, draft field and verdict names source ids; the server drops anything citing no valid source; if nothing survives, the answer is "Commons doesn't have a record of that". The model is told to say so itself when the sources do not answer.
- **Prompt injection (risk).** Sources are untrusted text written by members. They go to the model inside delimiters as data, the model has no tools and no links it can make (links are built by Commons from source ids), output is rendered as plain text, and a verdict can only point at a decision Commons sent. The worst case is a misleading sentence that still cites its (visible, checkable) source.
- **Answers can be wrong (risk).** Every answer says "AI answer: check the sources", shows the sources, and has "Not helpful" with a reason. Decision cards show the real record next to the generated text.
- **What "last visit" means (decided).** A visit ends after 2 hours without activity in that workspace. Catch me up covers changes since the end of the previous visit (at most 14 days back; older shows "a lot happened: here is the last week"), or a chosen window (last day, 3 days, week). "Mark as caught up" moves the start to now.
- **Shared digest brief (decided).** One digest brief per workspace per day from content every member can read, so one model call serves everyone and nobody sees what another member cannot. Personal parts of the digest stay deterministic.
- **Checks on decisions only (decided).** Duplicate and contradiction checks compare a decision with the workspace's other decisions (proposed and decided, not deleted; superseded ones only to say they were replaced). Decisions are visible to every member, so check results can be shown on the record to everyone. A verdict is advice: nothing is linked or superseded without a person choosing it.
- **Conflict notification (decided).** When someone proposes or finalizes a decision that the check says contradicts an existing decided decision and goes ahead without linking or replacing, the earlier decision's owner (or creator) gets one notification per pair.
- **AI-assisted badge (decided).** Decisions proposed from an AI draft keep `aiAssisted` and show "AI-assisted draft" on the record so readers know; editing does not clear it.
- **No ask history on the server (decided).** Answers live in the browser tab for the session; the server keeps a 15-minute cache keyed by person, question and sources. Saved answers are on the January list.
- **Losing access (decided).** Leaving a workspace or losing access to a page or channel removes it from future answers at once (retrieval checks at request time), deletes the member's cached AI output for that workspace, and a cached brief re-checks its citations before it is shown.
