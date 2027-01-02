# FRD: Real time (Horizon 3)

Status: approved for build 2026-12-30 (decisions taken under the author's delegation). Next: TDD, then the build on 31 December.

## Summary

The [PRD](./PRD.md) brings quick talk into Commons without turning it into another chat tool. This FRD fixes the features testably:

- **Channels** for topics, **direct and group messages** for people, both built on one conversation model.
- **Messages** with Markdown, mentions, reactions, files, quote replies, edits, unread state, search, and two ways out of quick talk: **Promote to decision** and **Move to a discussion**.
- **Presence, status and typing.**
- **Polls** anywhere, convertible into decision proposals.
- **Send later** and **reminders**, delivered within minutes.
- **Slash commands** in every composer.
- **An installable app with web push.**

The decisions in the PRD's Risks are final for this build.

Words used here:
- **Conversation:** a channel (public or private), a direct message (one or two people) or a group message (3 to 9 people). Every message belongs to one conversation.
- **Participant:** a member of a conversation. For a public channel, any workspace member can read it; only participants post and get its unread counts.
- **Manager:** a workspace OWNER or ADMIN (today's matrix).
- **Channel steward:** the channel's creator or a manager.
- **Visible:** Commons is open and the page is visible (not a hidden tab) on at least one of the person's devices.
- **Due:** a scheduled time that is now or earlier.

## Flows

**F1. Create a channel**
1. In the sidebar, a member chooses **Add channel → Create a channel** (shown only if the workspace setting allows them).
2. They enter a name (shown with "#"; typed text is lower-cased and spaces become hyphens), an optional description, and choose **Public** (anyone in the workspace can find and join) or **Private** (only people added).
3. On **Create**, the channel opens, they are its first participant, and the composer has focus. For a private channel, an **Add people** dialog opens next.

**F2. Browse and join channels**
1. **Add channel → Browse channels** lists public channels with name, description, participant count and whether you have joined, searchable by name; a tab lists archived channels.
2. Opening a channel you have not joined shows its messages read-only with a **Join channel** bar instead of the composer. Joining posts "Ada joined." and adds it to the sidebar.

**F3. Manage a channel**
1. The channel header shows the name, topic and participant count. **Channel details** (from the header) has tabs: About (name, topic, description, created by and date), People (list, add, remove), Settings (notification level, leave, archive).
2. Participants can change the topic and description; channel stewards can rename, remove people and archive. Every change posts a short system line ("Ada set the topic: …").
3. **Leave channel** removes it from your sidebar (private: you need to be added again). #general shows no Leave or Archive.
4. **Archive** makes the channel read-only for everyone (a bar says "This channel is archived"), keeps it in search and Browse → Archived; stewards can **Unarchive**.

**F4. Start a direct or group message**
1. From **New message** (sidebar), a member picks one or more people (up to 8 others) or themselves; from the member list or a person's card, **Message** opens the one-to-one conversation.
2. If the conversation with exactly those people exists, it opens; otherwise it is created when the first message is sent (an empty draft conversation is not created).
3. The conversation appears under **Direct messages** in everyone's sidebar when it has a message. **Close** hides it from your sidebar until a new message arrives.

**F5. Talk in a conversation**
1. The composer supports Markdown (the existing toolbar and preview), mentions with the member picker, files, and **Enter** to send (**Shift+Enter** for a new line). A failed send stays in place with "Not sent. Retry".
2. Messages show grouped by author (consecutive messages within 5 minutes share one header), with day dividers, "(edited)" when edited, reactions, and a quote block for replies.
3. Opening a conversation scrolls to the first unread message under a **New messages** line; otherwise to the latest. Scrolling up loads older messages 50 at a time. When new messages arrive while you are scrolled up, a **Jump to latest** pill shows the count.
4. A message's menu (hover, focus or long-press) offers: React, Reply (quote), Copy link, Edit and Delete (own; Delete also for managers in channels), Promote to decision, Move to a discussion, Remind me, and Mark unread.
5. **Up arrow** in an empty composer edits your last message; **Esc** cancels an edit.

**F6. Promote a message to a decision**
1. From a message's menu, **Promote to decision**; or select text inside one message and choose **Promote selection** from the bar.
2. The H2 new-decision form opens prefilled (question from the selection or the first line, up to 240 characters; source quoted with author, time and conversation name). In a private channel or conversation a notice says "This decision and the quote will be visible to everyone in <workspace>."
3. On **Propose**, the decision links back to the message; the message shows **Promoted to a decision** with a link.

**F7. Move to a discussion**
1. From a message's menu, **Move to a discussion**. A dialog asks for a title (prefilled from the message's first line) and lets you include up to 20 following messages (checkboxes, all from the same conversation).
2. **Start discussion** creates a discussion whose context quotes the chosen messages with authors, times and links; the conversation gets a system line "Ada started a discussion: <title>" linking to it. Private-conversation warning as in F6.

**F8. Presence and status**
1. Every avatar of a member in lists, the DM sidebar and the conversation header carries a presence dot: **Active** (filled), **Away** (hollow ring), **Do not disturb** (dot with a bar). Its text label is in the tooltip and the accessible name.
2. You are Active while Commons is visible and you used it in the last 10 minutes; otherwise Away. **Set yourself as away** in the account menu keeps you Away until you turn it off.
3. **Do not disturb** (account menu or `/dnd`) for 30 minutes, 1 hour, 2 hours, until tomorrow 09:00, or a custom time: push is held and others see the DND sign.
4. **Set a status**: an emoji and up to 100 characters, clearing after 30 minutes, 1 hour, 4 hours, today, this week or never. It shows next to your name in conversations, cards and member lists.

**F9. Typing**
1. While someone types in a conversation you have open, "Ada is typing…" (or "Ada and Sam are typing…", "Several people are typing…") shows under the messages.
2. It disappears 6 seconds after their last keystroke or when they send.

**F10. Run a poll**
1. From a composer's **Poll** button or `/poll`, a member writes a question (1 to 300 characters) and 2 to 10 options (1 to 120 each), and chooses: single or multiple choice, anonymous or not, and an optional closing time (1 hour, 1 day, 3 days, 1 week or custom).
2. The poll posts as a message (in a channel or conversation) or as a reply (in a discussion). Participants vote by choosing options; they can change their vote until it closes. Results show live as bars with counts and percentages (text, not only bar length); non-anonymous polls list voters per option.
3. The creator or a manager can **Close poll** any time; it also closes at its closing time. Closed polls show the final result and "Closed".
4. The creator or a manager can **Convert to decision** (open or closed): the poll closes and the H2 form opens prefilled (question, leading option as outcome, other options with votes as alternatives, the poll linked). On **Propose**, the poll shows "Converted to a decision" with a link.

**F11. Send later**
1. Next to **Send** in any composer, **Send later** offers: in 30 minutes, tomorrow at 09:00, next Monday at 09:00, and **Custom** (date and time picker in your time zone, at least 2 minutes ahead, at most one year).
2. The composer clears and shows "Scheduled for Fri 09:00. View scheduled".
3. **Scheduled** (sidebar, under Saved) lists your scheduled messages by time with the destination; each can be edited (text and time), sent now or cancelled.
4. At its time the message is posted as if sent then (author is you), and leaves the list.

**F12. Reminders**
1. **Remind me** on a message, reply, discussion or decision offers: in 20 minutes, in 1 hour, in 3 hours, tomorrow at 09:00, next week (Monday 09:00) and **Custom**; an optional note (up to 300 characters).
2. A free-standing reminder is made with `/remind me <when> <what>` or from the Reminders list.
3. At its time you get a notification "Reminder: <note or the item's first line>" (and a push), and a **Reminder** item in "Needs you" linking to the item, with **Done** and **Snooze** (20 minutes, 1 hour, tomorrow).
4. **Scheduled → Reminders** lists upcoming and fired reminders; each can be edited, done or deleted.

**F13. Slash commands**
1. Typing `/` at the start of a composer opens a menu of commands available here, filtered as you type, each with a one-line description and its arguments. **Up/Down** moves, **Enter** or **Tab** completes, **Esc** closes.
2. On **Enter** with a complete command, it runs; a command that needs more opens its dialog prefilled. Unknown commands are refused with "No command named /foo. Type /help." and the text stays.

**F14. Install and push**
1. On browsers that support installing, a quiet **Install Commons** item appears in the account menu (and once, a dismissible banner after the third visit). On iPhone and iPad it explains Share → Add to Home Screen.
2. **Settings → Notifications → Devices and push**: **Turn on push for this device** asks the browser for permission and lists the device ("Chrome on Windows", added date, last used). Each device can be removed; a test push can be sent.
3. Options: **Show message previews** (on by default; off shows "New message from Ada"), **Quiet hours** (a start and end time in your time zone; push is held), and which kinds push (follows your notification kinds).
4. A push opens Commons at the item. The installed app's icon shows your unread count where the platform supports badges.

## Functional requirements

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Create a channel. | 1 | Given a member allowed by FR-9, when they create a channel with a valid name and visibility, then it exists with them as the only participant, a CHANNEL_CREATED activity event is written for a public channel (none for private), and it shows in their sidebar. |
| FR-2 | Channel names. | 1 | Given a name, then it is stored lower-case, 1 to 80 characters of letters, digits, hyphens and underscores, unique among the workspace's channels (archived included); a duplicate is refused with "#name is taken". Description up to 1,000 characters, topic up to 250. |
| FR-3 | Browse and join. | 1 | Given public channels, then any member can list them (name, description, participant count, joined) and read their messages; joining adds them as a participant and posts a "joined" system line. Private channels never appear to non-participants, in Browse, search, Cmd-K or counts. |
| FR-4 | Add and remove people. | 1 | Given a channel, then any participant can add workspace members (up to 50 at once); a channel steward can remove participants (not from #general). People added to a private channel get CHANNEL_ADDED. |
| FR-5 | Leave. | 1 | Given a participant, when they leave, then they stop being a participant, the channel leaves their sidebar, and a "left" system line is posted; leaving #general is refused; the last participant leaving a private channel archives it. |
| FR-6 | Rename, topic, description. | 1 | Given a channel, then participants can change the topic and description and stewards can rename it (FR-2 rules; #general cannot be renamed); each change posts a system line and, for public channels, a CHANNEL_UPDATED event. |
| FR-7 | Archive and unarchive. | 1 | Given a channel other than #general, when a steward archives it, then posting, reacting, joining and polls are refused, a bar says it is archived, it stays searchable and in Browse → Archived, and scheduled messages to it fail (FR-44); unarchiving restores posting. |
| FR-8 | #general. | 1 | Given any workspace (existing or new), then it has one public #general; every member is a participant, members added later join it, and it cannot be left, archived, renamed or made private. |
| FR-9 | Who can create channels. | 1 | Given the workspace setting "Who can create channels" (Members, default; or Managers), then creation by others is refused on the server and the Create item is hidden. Only managers change the setting. |
| FR-10 | Channels in the sidebar. | 1, 3 | Given the channels you participate in, then the sidebar's Channels section lists them by name, bold when unread, with a mention count badge (text "3 mentions" for screen readers), muted channels dimmed; "Add channel" opens Create or Browse. |
| FR-11 | Direct message. | 2 | Given two members of a workspace, when either opens a conversation with the other, then exactly one DIRECT conversation exists for that pair (opened, not duplicated, under concurrency) and it is created only with its first message. |
| FR-12 | Group message. | 2 | Given 3 to 9 members including you, then exactly one GROUP conversation exists for that set; adding a person starts or opens the conversation for the new set; nobody can be added to or removed from an existing group, and anyone can leave it. |
| FR-13 | Message yourself. | 2 | Given a member, then a DIRECT conversation with only themselves exists on first use, labelled "<name> (you)". |
| FR-14 | Direct messages in the sidebar. | 2, 3 | Given conversations with messages, then the Direct messages section lists them by latest message with presence (FR-34), bold when unread with a count; Close hides one until a new message arrives. |
| FR-15 | Start points. | 2 | Given the member list, a person's card or New message, then Message opens (or starts) the conversation with them; New message accepts up to 8 others. |
| FR-16 | Send a message. | 3 | Given a participant of an open (not archived) conversation, when they send 1 to 4,000 characters of Markdown (or files with optional text), then the message is stored once even if the request is retried (client nonce), is shown to every participant, and the conversation's latest-message time updates. Empty or over-long text is refused. |
| FR-17 | History. | 3 | Given a conversation, then messages show oldest to newest with day dividers and author grouping (5 minutes), the newest 50 first and 50 more per scroll up, without duplicates or gaps while new messages arrive. |
| FR-18 | Edit with history. | 3 | Given your own message, when you edit it, then it shows "(edited)", earlier versions are viewable in the edit-history dialog, and mentions added by the edit notify only the newly mentioned. |
| FR-19 | Delete. | 3 | Given your own message (or any message in a channel, for a manager), when deleted, then its text, files and edit history are removed and it reads "This message was deleted."; quote replies to it show the same; a promoted decision keeps its quote (H2 FR-3). |
| FR-20 | Reactions. | 3 | Given a message, then participants can add and remove the eight existing reactions, with counts and who reacted (in the tooltip and accessible name). |
| FR-21 | Files. | 3 | Given the existing upload flow, then a message can carry up to 10 files (existing limits and storage quota), shown and downloaded as in replies; deleting the message deletes them. |
| FR-22 | Quote reply. | 3 | Given a message, when a participant chooses Reply, then their message shows a compact quote of the original (author and first 200 characters) linking to it; a deleted original shows "Original message deleted". |
| FR-23 | Mentions. | 3 | Given @username in a message, then a participant who can see it gets a MENTION notification; in a public channel a non-participant member is notified and the sender sees "Ada isn't in #x. Add them?"; in a private conversation non-participants are not notified and the sender sees "Ada can't see this conversation." @channel notifies all participants and @here those Active (FR-30), allowed in channels of up to 50 participants for anyone and for managers above that; otherwise refused with a message. |
| FR-24 | Unread and read. | 3 | Given a participant, then unread count = others' non-deleted messages after their read point (shown up to "99+"), mention count = those mentioning them (including @channel/@here); opening the conversation at the bottom while visible marks it read in every tab and device within 5 seconds; **Mark unread** on a message moves the read point to just before it. |
| FR-25 | Notification level per conversation. | 3, 9 | Given a conversation, then each participant chooses All messages, Mentions (default for channels) or Nothing (muted; default All for direct and group messages); Nothing hides badges except mentions and sends no notifications except mentions of you by name; the workspace level and notification kinds (Settings) still apply. |
| FR-26 | Promote a message. | 4 | Given a message the member can see, when they promote it (or a 1 to 1,000 character selection inside it) and propose, then the decision has `sourceMessageId`, `sourceConversationId` and `sourceQuote`, shows "From a message in #x by …" (or "From a direct message") linking to it for participants only, and the message shows "Promoted to a decision". A DECISION_PROMOTED_FROM_MESSAGE event is written; its summary never contains private text or names. |
| FR-27 | Move to a discussion. | 4 | Given a message and up to 20 following messages from the same conversation, when a participant starts a discussion, then it exists with the chosen title and a context quoting those messages with authors and links, and a system line in the conversation links to it. |
| FR-28 | Search messages. | 3, 10 | Given a search, then messages match by text when the searcher can see them (public channels of their workspaces; private channels and conversations they participate in), excluding deleted ones, as type "Message" with the conversation name, author and a snippet; the existing filters (workspace, author, date) apply. |
| FR-29 | Switch with Cmd-K. | 3 | Given Cmd-K, then channels you can see and members (to message) are listed by name with presence, and choosing one opens it. |
| FR-30 | Presence. | 5 | Given a member, then others see Active while they are visible and were active in the last 10 minutes, Away otherwise (or when set away), within 15 seconds of a change, in every workspace they share. |
| FR-31 | Do not disturb. | 5 | Given DND until a time, then others see the DND sign, push is held (FR-59), and it ends by itself at that time; it can be ended early. |
| FR-32 | Status. | 5 | Given an emoji and 1 to 100 characters with an expiry, then the status shows next to the member's name everywhere names show in H3 screens and member lists, and disappears at the expiry without a refresh. |
| FR-33 | Typing. | 5 | Given a direct or group message, or a channel of up to 50 participants, when a participant types, then others with it open see the typing line within 1 second; it clears within 6 seconds of the last keystroke or at once when they send; typing is never stored. |
| FR-34 | Presence is accessible. | 5, 10 | Given a presence dot, then its state is shown by shape as well as colour, and its accessible name includes the state ("Ada, Active"); a status is part of the accessible name. |
| FR-35 | Create a poll. | 6 | Given a participant (or, in a discussion, a member), when they create a poll with a 1 to 300 character question, 2 to 10 distinct options of 1 to 120 characters, single or multiple choice, anonymous or not and an optional closing time 5 minutes to 30 days ahead, then it posts as a message or a discussion reply and, outside private conversations, a POLL_CREATED event is written. |
| FR-36 | Vote. | 6 | Given an open poll, then each person who can see it can vote for one option (or several, for multiple choice) and change or remove their vote until it closes; votes on a closed poll are refused. |
| FR-37 | Results and anonymity. | 6 | Given a poll, then everyone who can see it sees each option's count and share (text) live; for a non-anonymous poll, the voters per option; for an anonymous poll, no one (creator and managers included) can see who voted for what. |
| FR-38 | Close a poll. | 6 | Given an open poll, when its creator or a manager closes it, or its closing time passes (within 5 minutes), then it is closed once, shows the final result, writes POLL_CLOSED (not for private conversations) and notifies the creator with POLL_CLOSED when closed by time. |
| FR-39 | Convert a poll. | 6 | Given a poll, when its creator or a manager converts it and proposes, then the poll is closed, the decision is a proposal with `sourcePollId`, question = poll question, outcome = leading option (or "Tied: A and B"), alternatives listing every other option with its votes, and the poll shows "Converted to a decision" linking to it. A poll converts once. |
| FR-40 | Polls in discussions. | 6 | Given a discussion, then a poll can be posted as a reply (the reply's text is the question), shows in the thread with the same voting and conversion, and live updates for everyone viewing the discussion. |
| FR-41 | Schedule a message. | 7 | Given any composer (channel, conversation, discussion reply), when a member schedules text for a time 2 minutes to 1 year ahead in their time zone, then a scheduled message exists (up to 100 pending per member) and the composer confirms with the time. |
| FR-42 | Manage scheduled messages. | 7 | Given your pending scheduled messages, then the Scheduled list shows them by time with destination; edit text and time, Send now (posts at once) and Cancel work and the list updates live in every tab. |
| FR-43 | Scheduled messages are sent once and on time. | 7 | Given a due scheduled message, then it is posted exactly once with the author and posted-at time of delivery, within 5 minutes of its time when QStash is configured and within 15 minutes through the sweep otherwise, and it triggers the usual notifications. Running the due job twice or concurrently posts once. |
| FR-44 | Failed scheduled sends. | 7 | Given a due scheduled message whose author can no longer post there (left, removed, channel archived, discussion deleted), then it is not posted, it shows as Failed with the reason in the Scheduled list (text kept, can be copied or rescheduled elsewhere) and the author gets SCHEDULED_SEND_FAILED. |
| FR-45 | Remind me. | 7 | Given a message, reply, discussion or decision the member can see, when they choose a time 1 minute to 1 year ahead and an optional note, then a reminder exists linked to the item (up to 200 pending per member); free-standing reminders need a note. |
| FR-46 | Reminder delivery. | 7 | Given a due reminder, then its owner gets exactly one REMINDER_DUE notification (and push, FR-59), "Needs you" shows a Reminder item until Done, and Snooze moves it to the chosen time and removes the item until then. A reminder for an item the owner can no longer see fires with "You no longer have access to this item." |
| FR-47 | Reminders list. | 7 | Given your reminders, then Scheduled → Reminders lists upcoming and fired-not-done reminders; edit, Done and Delete work and update live. |
| FR-48 | Command menu. | 8 | Given a composer whose text starts with "/", then the menu lists the commands available in that place (FR-49 to FR-54), filters by prefix, is keyboard operable (Up, Down, Enter, Tab, Esc) and is announced as a listbox with the active option. |
| FR-49 | /decide. | 8 | Given `/decide <question>` in a channel or conversation, then a General proposal owned by the sender exists with `sourceMessageId` of a decision card message posted in the conversation; in a discussion composer, the proposal is created from that discussion and nothing is posted; `/decide` alone opens the prefilled form. |
| FR-50 | /poll. | 8 | Given `/poll Question \| Option 1 \| Option 2 …`, then the poll dialog opens prefilled (or posts directly with Ctrl+Enter when valid); fewer than 2 options opens the dialog with a message. |
| FR-51 | /remind. | 8 | Given `/remind me <when> <what>` or `/remind #channel <when> <what>`, then `<when>` is understood for: "in N minutes/hours/days/weeks", "tomorrow", weekday names, "next week", "at 9", "at 9:30", "at 14:00", "9am", ISO dates, combined ("Friday at 3pm"); a personal reminder or a scheduled message to the channel is created and confirmed with the exact time in words; an unclear `<when>` opens the picker with the text kept. |
| FR-52 | Text commands. | 8 | Given `/shrug [text]`, then the message is the text followed by ¯\\\_(ツ)\_/¯; given `/me <text>`, then the message shows as an action ("*Ada* is reviewing the deck"). |
| FR-53 | Conversation commands. | 8 | Given `/topic <text>`, `/invite @a @b`, `/leave`, `/mute` (toggle Nothing and back) in a channel, then each does what F3 and FR-25 do with the same permissions and system lines; outside channels they are not offered. |
| FR-54 | Status commands and help. | 8 | Given `/status [emoji] <text>` (or `/status clear`), `/away` (toggle), `/dnd <duration>` (for example "1h", "30m", "until 9"), then FR-31 and FR-32 apply; `/help` opens a dialog listing every command with examples. |
| FR-55 | Command errors. | 8 | Given an unknown command, missing arguments or a command not allowed here, then nothing is sent, the text stays, and an inline message explains (FRD States and copy). Messages starting with "//" send as text starting with "/". |
| FR-56 | Installable app. | 9 | Given a supported browser, then Commons passes the installable checks (manifest with name, short name, icons 192 and 512 px including maskable, start URL `/workspace`, display standalone, theme colours for light and dark) and offers Install (F14); installed, it opens to Home. |
| FR-57 | Service worker and offline page. | 9 | Given the service worker, then it caches only the app shell's static files and an offline page ("You're offline. Commons will reconnect when you're back."); it never caches API responses or message content; a new version activates on the next load. |
| FR-58 | Push per device. | 9 | Given a member on a browser that supports push, when they turn push on for the device and grant permission, then a subscription is stored for them (endpoint, keys, device label) and listed; removing it or signing out on that device deletes it; up to 10 devices per member. |
| FR-59 | When push is sent. | 9 | Given a new in-app notification of kind DIRECT_MESSAGE, CHANNEL_MESSAGE, MENTION, CHANNEL_ADDED, REMINDER_DUE, SCHEDULED_SEND_FAILED, POLL_CLOSED or REVIEW_REQUESTED that passed the person's preferences, then a push goes to each of their devices unless they are visible (FR definitions), in DND, or in quiet hours (held pushes are not sent later; the notification stays in-app). Pushes for one conversation are collapsed (replace the previous one on the device) and at most one per conversation per 30 seconds. |
| FR-60 | Push content and opening. | 9 | Given a push, then it shows the title (workspace and conversation or item), the body (the message's first 120 characters, or "New message from Ada" when previews are off; mentions and DMs from private conversations follow the same setting) and opens Commons at the item; the notification is marked read when opened from push. |
| FR-61 | Quiet hours. | 9 | Given quiet hours from a start to an end time in the member's time zone (may cross midnight), then no push is sent in that window. |
| FR-62 | App badge. | 9 | Given an installed app on a platform with the Badging API, then its badge shows the member's total unread direct messages and mentions and clears when read. |
| FR-63 | Dead subscriptions. | 9 | Given a push service answering 404 or 410 for a subscription, then the subscription is deleted; other errors are logged and not retried, and never block or undo the in-app notification. |
| FR-64 | Activity events. | 10 | Given channel created, updated, archived or unarchived (public channels), poll created, closed or converted (outside private conversations), and a message promoted to a decision, then one activity event is written in the same transaction and shows in the activity feed; no event is ever written for a message, a direct or group message, or anything in a private channel. |
| FR-65 | Notifications. | 10 | Given DIRECT_MESSAGE (one per conversation until read), CHANNEL_MESSAGE (channels on All; one per channel until read), MENTION (from messages), CHANNEL_ADDED, REMINDER_DUE, SCHEDULED_SEND_FAILED and POLL_CLOSED, then each respects notification kinds, workspace levels (DIRECT_MESSAGE, MENTION, CHANNEL_ADDED, REMINDER_DUE and SCHEDULED_SEND_FAILED count as "involves me") and FR-25, links to its item, and reading the conversation marks its message notifications read. |
| FR-66 | Live updates. | 10 | Given any screen in F1 to F14 open in two tabs or by two people, when a change in this FRD happens in one, then the other updates within 2 seconds for messages, typing and reads (5 seconds for everything else) without a refresh, keeping drafts and scroll position; a private conversation's notices reach only its participants' channels. |
| FR-67 | Losing access. | 10 | Given a member removed from a workspace, then they leave all its conversations in the same transaction, their live connection is revoked (existing), their pending scheduled messages there fail (FR-44) and reminders there are deleted; given a member removed from a private channel, then they stop receiving its notices and can no longer read it. |
| FR-68 | Export and erasure. | 10 | Given an account export, then it includes the member's messages (with conversation names they could see), polls they created, their own votes, scheduled messages, reminders, status and push devices (labels only); given erasure, then their messages and polls stay with the author shown as "Former member", votes keep counts but lose the voter, and scheduled messages, reminders, status and push subscriptions are deleted. |
| FR-69 | Landing pages and changelog. | 10 | Given the release, then the Features page describes the H3 features, the Roadmap shows H3 as shipped and H4 next, and the Changelog has an entry. |

## Non-functional requirements

| ID | Requirement | Measure |
| --- | --- | --- |
| NFR-1 | Additive data change. | One migration that only adds tables, columns, enum values and relaxed CHECKs (reactions and attachments gain a message target); existing data reads unchanged; every existing workspace gets #general with all current members. Tested on a copy of the seed. |
| NFR-2 | Private stays private. | No text, name or id of a private channel or conversation appears in search, Cmd-K, activity events, live notices on `ws:` channels, notifications or exports of non-participants (real-database tests assert each path). |
| NFR-3 | Fast enough. | Send to visible in another browser under 2 seconds at p95 (Playwright, local driver); `conversation.list` with 50 conversations under 150 ms p95 and `message.list` (50) under 200 ms p95 on a seeded workspace of 100,000 messages in CI. |
| NFR-4 | Accessible. | New screens pass WCAG 2.2 AA in light and dark (automated check, 0 violations). The message list is a `log` region; new messages are announced through the existing polite announcer in batches ("3 new messages from Ada in #design"); typing is not announced; menus and the slash listbox follow the ARIA patterns; targets at least 24 by 24 px. |
| NFR-5 | Responsive. | Every new screen works at 390, 820 and 1440 px with no horizontal page scroll; on phones the conversation is full screen with the composer above the keyboard (visual viewport) and long-press opens the message menu. |
| NFR-6 | Due work exactly once. | Scheduled messages, reminders and poll closings are claimed with a conditional update; a delivery repeated by QStash, the sweep, or both at once produces one result (tested concurrently). |
| NFR-7 | Permissions on the server. | Every mutation and query checks workspace membership and conversation access on the server (tested per role and per conversation kind); hidden buttons are never the only guard. |
| NFR-8 | $0. | Only free plans (PRD table); new dependencies limited to `web-push` and `@upstash/qstash`. |
| NFR-9 | Rate limits. | Shared limiter budgets per member per minute: send 60, edit and delete 60, react 120, typing 30, create conversation 20, channel changes 30, poll create 20, vote 120, schedule and remind 30, push subscribe 10, slash run 60. |
| NFR-10 | Ably budget guard. | Typing notices are throttled to one per person per conversation per 3 seconds on the server and can be switched off with one constant; presence uses existing channels only; no new Ably channels. |
| NFR-11 | Trusted callers only. | The QStash callback verifies the `Upstash-Signature` (current and next signing keys); the sweep requires `DIGEST_RUN_SECRET`; push keys never reach the browser except the public VAPID key. |
| NFR-12 | Resilient sending. | A send retried after a network error never duplicates (nonce unique per author); a send during a live outage still appears to others when they reconnect or refocus (existing catch-up). |

## Permissions

| Action | Member | Participant | Channel steward | Manager |
| --- | --- | --- | --- | --- |
| Create a channel | If the setting is Members | — | — | Yes |
| Browse and read public channels, join | Yes | Yes | Yes | Yes |
| Read a private channel or conversation | No | Yes | Yes (if participant) | Only if participant |
| Post, react, quote, vote, schedule, poll | — | Yes (not archived) | Yes | If participant |
| Add people to a channel | — | Yes | Yes | If participant |
| Remove people, rename, archive, unarchive | — | — | Yes | Yes (public; private if participant) |
| Topic and description | — | Yes | Yes | If participant |
| Edit own message | — | Yes | Yes | Yes |
| Delete a message | — | Own | Own | Own; any in channels they can read |
| Promote a message, move to a discussion | — | Yes | Yes | If they can read it |
| Close or convert a poll | — | Creator | Creator | Yes (where they can read it) |
| Change "who can create channels" | No | — | — | Yes |
| Direct and group messages | Any members of the same workspace | — | — | Same as members |
| Reminders, scheduled messages, status, push devices | Own only | Own only | Own only | Own only |

## States and copy

Presence labels: "Active", "Away", "Do not disturb until 14:00". Status expiry choices: "30 minutes", "1 hour", "4 hours", "Today", "This week", "Don't clear".

Conversation labels: channels "#design"; direct "Ada Lovelace"; yourself "Ada Lovelace (you)"; group "Ada, Sam and Lin" (more than three: "Ada, Sam and 4 others").

System lines: "Ada joined.", "Ada left.", "Ada added Sam and Lin.", "Ada removed Sam.", "Ada set the topic: …", "Ada renamed the channel to #design-team.", "Ada archived the channel.", "Ada started a discussion: …", "Ada proposed a decision: …".

Empty states:
- New channel: "This is the start of #design. Say hello, or run /poll to ask the team something."
- New direct message: "This is the start of your conversation with Ada."
- Message yourself: "Notes to self. Drafts, links and /remind me live here."
- Browse, none: "No public channels yet. Create one for a topic your team talks about often."
- Scheduled, none: "Nothing scheduled. Use Send later next to Send."
- Reminders, none: "No reminders. Choose Remind me on any message, reply or decision."
- Devices, none: "Push is off on all your devices."

Errors and notices:
- Name taken: "#design is taken. Try another name."
- Archived: "This channel is archived. Unarchive it to post." (stewards) / "This channel is archived." (others)
- Not allowed to create: "Only managers can create channels in this workspace."
- @channel refused: "@channel is limited to managers in channels with more than 50 people."
- Mention non-participant (public): "Ada isn't in #design. Add them?" (Add / Don't add); (private) "Ada can't see this conversation."
- Private promote: "This decision and the quote will be visible to everyone in <workspace>."
- Scheduled failed: "Not sent: you're no longer in #design." / "Not sent: the channel was archived." / "Not sent: the discussion was deleted."
- Slash unknown: "No command named /foo. Type /help to see commands."
- Slash not here: "/topic works in channels."
- Unclear time: "We couldn't read "next-ish Friday". Pick a time."
- Push unsupported: "This browser can't receive push." / iPhone: "Add Commons to your Home Screen to get push on iPhone and iPad."
- Push blocked: "Notifications are blocked for Commons in this browser. Allow them in the browser's site settings."
- Send failed: "Not sent. Retry".

## Out of scope

- Threads in channels; huddles, calls and video; bots and integrations (H5); AI summaries (H6); guests, retention policies, legal hold and compliance export (H7); shared channels across workspaces; custom emoji; link previews; pinned and saved messages; email for messages or reminders; native apps; offline reading. Several are on the TDD's January list.

## Traceability

| PRD goal | FRs and NFRs |
| --- | --- |
| 1. Channels | FR-1 to FR-10 |
| 2. Direct and group messages | FR-11 to FR-15 |
| 3. Messages | FR-16 to FR-25, FR-28, FR-29, NFR-3, NFR-12 |
| 4. Promote and move | FR-26, FR-27 |
| 5. Presence and typing | FR-30 to FR-34, NFR-10 |
| 6. Polls | FR-35 to FR-40 |
| 7. Scheduled messages and reminders | FR-41 to FR-47, NFR-6, NFR-11 |
| 8. Slash commands | FR-48 to FR-55 |
| 9. Installable app and push | FR-56 to FR-63, NFR-11 |
| 10. Live, accessible, searchable, private | FR-64 to FR-69, NFR-1, NFR-2, NFR-4, NFR-5, NFR-7, NFR-8, NFR-9 |
