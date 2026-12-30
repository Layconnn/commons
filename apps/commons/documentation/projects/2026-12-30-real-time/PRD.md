# PRD: Real time (Horizon 3)

Status: approved for build 2026-12-30 (decisions taken under the author's delegation) · Horizon 3 · Issue #340. FRD and TDD in this folder.

This is the second project written under the per-horizon process agreed on 2026-12-15: one PRD, one FRD and one TDD for the whole horizon (see "December 2026 plan" in `ROADMAP-commons.md`). H3 is built on 31 December by about eight agents working in parallel, so the TDD's delivery plan is shaped for that. Each feature still ships as its own issue and pull request into `dev`.

## Problem

Commons is where a team reasons in the open: discussions for long-form thinking, decisions as a durable record. But most of a working day is not long-form. "Is the deploy done?", "lunch at 1?", "can someone look at this?" happen in a chat tool, and that is where the team stays. The decision record then loses the moments that matter:

- **Quick talk lives somewhere else.** The test team still keeps a chat tool open for small questions, so Commons is a place people visit instead of a place they work. The H1 gate ("uses Commons daily without moving threads back to chat") is fragile while every quick question needs another app.
- **Agreement made in chat never reaches the record.** "OK, let's ship on Fridays" in a chat tool is never typed into a decision. Commons' signature is lost exactly where agreements are most casual.
- **Nobody can see who is around.** There is no sign that a teammate is online, away or typing, so people fall back to chat to check before asking.
- **Quick votes are clumsy.** Choosing between three options takes a thread of "+1" replies, and the result is not connected to any decision.
- **Timing is manual.** There is no way to send something at 9:00 tomorrow or be reminded about a reply on Friday.
- **Power users have no shortcuts.** Every action is a few clicks; there is no keyboard path from "we agreed" to a proposal.
- **Commons is a browser tab.** It cannot be installed and cannot notify anyone when the tab is closed, so a direct question waits until the person happens to look.

The H3 gate says it plainly: quick talk happens in Commons instead of a separate chat tool.

## Goals and non-goals

Goals:

1. A workspace has **channels**: persistent, named topic rooms (public or private) for quick talk alongside long-form discussions, with a default **#general** everyone is in.
2. Members can talk in **direct messages** (one to one, including with themselves) and **group messages** (3 to 9 people).
3. Messages are first-class: Markdown, mentions (including @channel and @here), reactions, files, quote replies, edits with history, deletion, unread counts and a "New messages" line, and they are **searchable**.
4. **Every message can become a decision** (H2's promote, from a message or selected text) or **start a discussion** when quick talk needs long-form space. This is Commons' edge: quick talk is not a dead end.
5. Members see **presence** (active, away, do not disturb), can set a **status**, and see who is **typing**.
6. Anyone can run a **poll** inside a discussion, channel or conversation; a poll can **convert into a decision proposal** with its result attached.
7. Members can **schedule a message** ("send later") and set **reminders** ("remind me about this on Friday") on any message, reply, discussion or decision, delivered within a few minutes of the time.
8. A **slash command** menu in every composer: `/decide`, `/poll`, `/remind`, `/shrug`, `/me`, `/topic`, `/invite`, `/leave`, `/mute`, `/status`, `/away`, `/dnd`, `/help`.
9. Commons is an **installable app** (PWA) on desktop and phone, with **web push notifications** for direct messages, mentions, reminders and channels set to "All messages", respecting notification levels, do not disturb and quiet hours.
10. Everything **updates live** without a refresh, works on phone, tablet and desktop in light and dark, meets WCAG 2.2 AA, and is in search, notifications, the activity feed (where it belongs), export and erasure.

Non-goals:

- **Not a Slack clone.** No threads inside channels (quote replies plus "Move to a discussion" instead), no huddles, calls or video, no bots or third-party integrations (H5 and later), no shared channels between workspaces, no custom emoji.
- No AI summaries of channels (H6).
- No guests, per-channel retention policies, legal hold or compliance export of private conversations (H7).
- No email for messages or reminders beyond what exists (the Resend free limit is kept for the digest and security email).
- No native mobile apps; the PWA is the phone app.
- No offline reading of messages (privacy: message content is not cached on the device).

## Users and jobs

- **A member with a quick question** wants to ask the right channel or person and get an answer in minutes, without opening a chat tool.
- **A member in a busy channel** wants to see what is new since they last looked, catch mentions of them, and mute what is not theirs.
- **A team that just agreed in chat** wants to turn that message into a proposal in two clicks, or run `/decide` without leaving the keyboard.
- **A lead choosing between options** wants a quick poll whose result becomes a proposal everyone can review.
- **Someone working across time zones** wants to schedule a message for the other side's morning and be reminded to follow up.
- **A member away from the desk** wants a phone notification for a direct question, and silence during quiet hours.
- **A keyboard user or screen-reader user** wants new messages announced politely, every action reachable without a mouse, and presence that is not shown by colour alone.
- **The author, operating Commons**, wants it to stay at $0, built on the existing live updates (Ably), notification, search and scheduler patterns, and testable in CI.

## Scope

The seven features, each a group of rows in the FRD:

| # | Feature | What ships |
| --- | --- | --- |
| 1 | Channels | Create public or private channels (name, topic, description), browse and join public channels, add and remove members, leave, archive and unarchive, rename. Every workspace gets **#general** (all members, cannot be left or archived). New members join #general automatically. A workspace setting decides whether members or only managers can create channels. Sidebar section "Channels" with unread and mention badges. |
| 2 | Direct and group messages | Start a conversation with one person, yourself, or 2 to 8 others (fixed membership; adding someone starts a new group). Sidebar section "Direct messages" with presence. Start one from the member list, a profile card or "New message". |
| 3 | Messages (shared by channels and conversations) | Markdown, mentions, @channel and @here, the eight reactions, files (existing uploads), quote replies, edit with history, delete, "New messages" line, jump to latest, older history on scroll, unread and mention counts, per-conversation notification level (All, Mentions, Nothing), **Promote to decision**, **Move to a discussion**, search results for messages and Cmd-K switching to channels and people. |
| 4 | Presence and typing | Active, away (automatic after 10 minutes idle or when no tab is open) and do not disturb (manual, with an end time); a status text and emoji with an expiry; "Ada is typing…" in conversations; presence dots with a text label on avatars, in the DM list and the member list. |
| 5 | Polls | A poll (question, 2 to 10 options, single or multiple choice, optionally anonymous, optional closing time) inside a discussion (as a reply), a channel or a conversation. Live results, change your vote until closed, close by the creator or a manager or at the closing time, **Convert to decision** creates a proposal with the result. |
| 6 | Scheduled messages and reminders | "Send later" on every composer (channel, conversation, discussion reply) with quick picks and a custom time in your time zone; a "Scheduled" list to edit, send now or cancel. "Remind me" on any message, reply, discussion or decision, plus free-standing reminders; reminders arrive as a notification (and push) and a "Needs you" item with Done and Snooze. Delivered within a few minutes. |
| 7 | Slash commands | A command menu when a composer starts with `/`, with descriptions, arguments and keyboard selection: `/decide`, `/poll`, `/remind`, `/shrug`, `/me`, `/topic`, `/invite`, `/leave`, `/mute`, `/status`, `/away`, `/dnd`, `/help`. Commands that need more show a small dialog prefilled from what was typed. |
| 8 | Installable app and push | A web app manifest, icons and a service worker (app shell and an offline page only); an install prompt on supported browsers and "Add to Home Screen" instructions on iPhone and iPad; per-device web push (opt in, list and remove devices), message previews on or off, quiet hours, an app badge with the unread count. |

(Real-time updates themselves already exist: the live updates project. H3 builds on them.)

Across all features:

- **Permissions** are checked on the server for every action (FRD Permissions table); workspace managers cannot read private channels or conversations they are not in.
- **Rate limits** on every new mutation with the shared limiter.
- **Activity events** for channel lifecycle, polls and promotions in public channels; never for private conversations, and never one per message (the feed stays about decisions and discussions).
- **Search** finds messages the searcher can see; Cmd-K switches to channels and people.
- **Notifications** for direct messages, mentions, being added to a channel, reminders, failed scheduled sends and polls closing, respecting notification kinds, workspace levels and per-conversation levels.
- **Live by default:** every new screen updates in all tabs and devices without a refresh.
- **Accessibility:** WCAG 2.2 AA in light and dark, phone (390 px), tablet (820 px) and desktop (1440 px).
- **Export and erasure**, **landing pages** (Features, Roadmap, Changelog at release) and **canvas Built boards** for the new screens.

Deferred (January list in the TDD): threads in channels, link previews, pinned and saved messages, message search filters by channel and person, a digest section for unread messages, shared channels, channel analytics, scheduled polls, recurring reminders, huddles.

## Free plan limits checked (30 December 2026)

| Service | Free limit | H3 use at test-team scale (5 to 10 people) | Headroom |
| --- | --- | --- | --- |
| Ably (live updates, presence) | 6 million messages a month, 200 concurrent connections, 200 concurrent channels, 200 presence members per channel, 500 per-second rate, 500 monthly active users on MAU accounts; over the monthly limit Ably throttles to 1,600 messages an hour | About 300,000 to 600,000 messages a month: each message notice is counted once per subscriber, typing notices at most one per person per conversation every 3 seconds, presence enter, update and leave per tab | About 25 heavily active members before the monthly limit matters. **No new Ably channels**: H3 reuses `ws:<workspace>` and `user:<user>`, so the 200 concurrent channels limit is not touched |
| Upstash Redis (rate limits, typing throttle, presence for push) | 500,000 commands a month, 256 MB | About 100,000 to 150,000 extra commands a month | Comfortable; typing and presence writes are throttled |
| Upstash QStash (scheduled sends, reminders, poll closing) | 1,000 messages a day, delays up to 7 days | One message per scheduled item (plus one per edit) | Comfortable; when the daily limit is hit, the 5-minute sweep delivers instead |
| GitHub Actions (5-minute sweep) | Free and unmetered for the public repository | 288 short runs a day | Comfortable |
| Web push (browser push services) | Free (VAPID, no account) | One push per notification per device | No limit to manage |
| Neon (messages) | 0.5 GB storage on the free plan | About 150 MB a year at 500 messages a day | Fine for a year at test-team scale; watched in the devops checks |
| Vercel Hobby | Function invocations and duration within Hobby limits; cron is daily only | One invocation per message, typing notice and due item | Fine at test-team scale |

## Success measures

- A member posts in a channel and a second member sees it within 2 seconds without a refresh (p95 in the browser test).
- A direct message reaches the other person's open tab within 2 seconds and, with the tab closed and push on, their device within 10 seconds.
- A message, or selected text in it, becomes a decision proposal linking back to the message; `/decide` creates a proposal; a poll converts into a proposal with its result. Each checked by a browser test.
- Unread and mention counts match the data and clear in every tab when read, checked by real-database and browser tests.
- Presence shows active, away and do not disturb with text labels, and "typing" appears within 1 second and clears within 6 seconds, checked by browser tests.
- A scheduled message is sent once, within 5 minutes of its time when QStash is reachable and within 15 minutes through the sweep when it is not; running the due job twice or concurrently sends once (real-database tests).
- A reminder notifies once and shows in "Needs you" until Done or snoozed.
- Every slash command in the list parses and runs, checked by unit and browser tests.
- Commons installs as an app (Lighthouse installable check) and a push arrives for a direct message on a subscribed device (checked manually on Chrome desktop, Android and iPhone, and in CI with a fake push service).
- Private channels and conversations never appear in search, activity, live notices on workspace channels, or exports of people who are not in them (real-database tests).
- New screens pass WCAG 2.2 AA in light and dark (the existing automated check), at phone, tablet and desktop widths.
- Running cost stays $0.

## Constraints

- **Budget:** $0. New free services: Upstash QStash (same Upstash account as Redis) and web push with VAPID keys. New open-source libraries: `web-push` (MIT) and `@upstash/qstash` (MIT). No paid plan.
- **Live updates stay content-free:** notices say what changed, never the content; tabs fetch messages through the usual checked queries. Private conversations' notices go only to their members' own channels.
- **Browsers stay subscribe-only** on Ably, except presence on their workspaces' channels. Typing goes through the server.
- **Data:** one additive migration; existing workspaces get #general with all current members. Production migrations go through `migrate-production.yml` with the author's approval.
- **Precision:** scheduled sends, reminders and poll closings within a few minutes; the TDD chooses QStash with a GitHub Actions sweep as the backstop.
- **Permissions:** today's workspace roles plus channel membership; managers do not see private conversations they are not in.
- **Accessibility:** WCAG 2.2 AA; new messages announced politely and in batches (the live updates announcer); presence and unread state never shown by colour alone; every action keyboard reachable.
- **Process:** one issue and pull request per TDD row into `dev`, merged when all checks pass; live updates tested in each pull request.

## Risks and open questions

Product decisions were delegated by the author and are recorded here as **decided**.

- **Schedule (risk).** Eight features in one build day across about eight agents. Row 1 lands every schema, validator, stub and live rule first; the other rows own separate files. What does not fit goes to the January list rather than slipping the horizon.
- **One model for channels and conversations (decided).** Channels, direct messages and group messages are one "conversation" with a kind, so messages, unread state, notifications, polls and search are written once.
- **No threads in channels (decided).** A quoted reply covers "replying to that"; anything longer becomes a discussion with "Move to a discussion", which is Commons' answer to threads. Threads are on the January list if the test team asks.
- **Promoting a private message (decided).** Any participant can promote a message from a private channel or conversation. The form warns that the decision and its quote will be visible to the whole workspace; the link back only opens for participants.
- **Poll conversion (decided).** Converting closes the poll and creates a **proposal** (never a final decision): the question is the poll's, the outcome is prefilled with the leading option (or "Tied: A and B"), alternatives list the other options with their votes, and the decision links to the poll. Reviews then work as usual.
- **`/decide` (decided).** `/decide <question>` creates a General proposal owned by the person who typed it and posts a decision card in the conversation (in a discussion composer it creates the proposal from that discussion and posts nothing). Without a question it opens the prefilled form.
- **Who can create channels (decided).** Any member by default; a workspace setting can restrict it to managers.
- **#general (decided).** Every workspace has one; every member is in it and cannot leave; it cannot be archived or made private.
- **Managers and private conversations (decided).** Managers cannot read private channels or conversations they are not in, and private channel names are not listed to non-members. Compliance access belongs to H7.
- **Group messages (decided).** 3 to 9 people including you, fixed membership; adding someone starts a new group, like most chat tools, so nobody gains history they were not part of.
- **Self messages (decided).** A conversation with yourself is allowed: notes, drafts and reminders.
- **@channel and @here (decided).** Anyone may use them in channels of up to 50 members; in larger channels only managers. @here notifies members who are active now. Neither works in #general for members in workspaces of more than 50 people.
- **Mentioning someone who cannot see it (decided).** In a public channel they are notified and the sender is offered "Add them to #channel"; in a private channel or conversation they are not notified and the sender is told.
- **Edits and deletion (decided).** Edits are allowed any time and keep history (the H1 edit-history pattern). Deleting removes the content and its history and leaves "This message was deleted." Managers can delete messages in channels, not in direct or group messages.
- **No activity event per message (decided).** The activity feed stays about decisions and discussions: channel lifecycle, polls and promotions in public channels are events; messages are not, and nothing private ever is.
- **Typing indicators (decided).** Shown in direct and group messages and channels of up to 50 members, to keep within the Ably budget.
- **Anonymous polls (decided).** Voter ids are stored only to enforce one vote and let you change it; results never show who voted, to anyone, and exports include only your own votes.
- **Scheduler (decided).** QStash delivers each item at its time (free, 1,000 a day, up to 7 days ahead); a GitHub Actions sweep every 5 minutes catches anything missed and arms items as they come within 7 days. Vercel Cron is daily on Hobby and Vercel Schedules have a 15-minute jitter on Hobby; GitHub Actions alone can be delayed by 15 minutes or more. The TDD has the comparison.
- **Push (decided).** Push for direct messages, mentions, reminders, being added to a channel, failed scheduled sends and channels set to All messages; not sent while the person has Commons visible on any device; held during do not disturb and quiet hours; message previews on by default with a setting to hide them.
- **Offline (decided).** The service worker caches the app shell and an offline page only; no message content is stored on the device.
- **Reminders by email (decided no).** In-app, "Needs you" and push only, so the Resend free limit is not at risk.
- **Ably budget growth (risk).** At about 25 heavily active members the monthly message limit comes close. Typing indicators are the first thing the TDD can switch off (one constant), and the next step is Ably's paid plan, which is a cost trigger to raise with the author, not a silent change.
- **iPhone push (risk).** Web push on iOS works only for an app added to the Home Screen (iOS 16.4 and later). The install instructions say so; the settings page shows the reason when push is unavailable.
