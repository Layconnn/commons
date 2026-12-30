# FRD: Knowledge (Horizon 4)

Status: approved for build 2026-12-30 (decisions taken under the author's delegation). Next: TDD, then the build on 1 January 2027.

## Summary

The [PRD](./PRD.md) brings the writing that produces decisions into Commons. This FRD fixes the features testably:

- **Pages** in a tree, with access levels, owners, trash, search and Saved.
- A **block editor** on Tiptap's open-source extensions.
- **Templates**, built in and per workspace.
- **Backlinks** between pages, and from decisions to pages.
- **Decisions in pages**: live embeds, propose from a selection, "Decisions from this page".
- **Block comments** that never change the document.
- **History** with versions, comparison and restore.
- **Databases** with typed properties, table and board views.
- **Collaborative editing** with Yjs, at $0.
- **Verified pages** with owners and review dates.
- **Meeting notes to decisions** and tracked action items.

The decisions in the PRD's Risks are final for this build.

Words used here:
- **Page:** a document in a workspace. A **database** is a page whose content is a table of **rows**; each row is also a page.
- **Access:** Workspace (every member reads and edits), Locked (every member reads and comments; the owner, chosen **page editors** and managers edit), Private (only the creator).
- **Reader / editor:** a member allowed to read / edit a page under its access.
- **Owner:** the member responsible for a page (the creator unless handed over).
- **Manager:** a workspace OWNER or ADMIN (today's matrix).
- **Block:** a top-level or nested unit of a page (paragraph, heading, list item, to-do, table, embed…). Every block has a stable id.
- **Embed:** a block that renders another record live (a decision).
- **Action item:** a to-do block with a person mention (its owner) and optionally a date chip (its due date).
- **Visible:** Commons is open and the page is visible (not a hidden tab).

## Flows

**F1. Create a page**
1. In the sidebar, **+** next to "Pages" (or "Private"), or **New page** in the Pages browser or Cmd-K, creates an untitled page and opens it with the title focused. **+** on a page row in the tree creates a child page.
2. An empty page shows template chips under the title ("Proposal", "Meeting notes", "Project spec", "More templates…") and "Press / for blocks".
3. The page header shows breadcrumbs, the icon (choose an emoji, or remove), the title, the access badge, the owner, and actions (Share and access, Save, Move, History, Export, Move to trash).

**F2. Organize pages**
1. The sidebar's **Pages** section is a tree of workspace pages; **Private** lists your private pages. Rows expand and collapse; the tree follows the ARIA tree pattern (arrows, Home, End, Enter).
2. Drag a row onto another to nest it, or between rows to reorder; **Move to…** in a row's menu opens a searchable picker (the keyboard path).
3. **Pages browser** (sidebar "All pages"): every page you can read, with filters (All, Created by me, Recently edited, Verified, Needs review, Templates, Trash), sort (Last edited, Title, Created) and a title filter.

**F3. Access and ownership**
1. **Share and access** shows the access level with a one-line explanation of each, the owner, and for Locked pages the page editors (add or remove members).
2. Changing to Private is offered only to the creator and only when the page has no children by others. A private page shows **Publish to workspace**.
3. **Make someone else the owner** picks a member.

**F4. Trash**
1. **Move to trash** moves the page and its children; a toast offers **Undo**.
2. Trash (in the browser) lists trashed pages with who trashed them and when; **Restore** puts the page and its children back where they were (or at the top level if the parent is gone); **Delete forever** asks for confirmation.
3. Links and embeds to a trashed page show "This page is in the trash".

**F5. Write in the editor**
1. Typing writes paragraphs. Markdown shortcuts work at the start of a block (`#`, `##`, `###`, `-`, `*`, `1.`, `[ ]`, `>`, ```` ``` ````, `---`) and inline (`**bold**`, `*italic*`, `` `code` ``, `~~strike~~`, `==highlight==`).
2. `/` opens the block menu (a listbox filtered as you type) with Text, Heading 1 to 3, Bulleted list, Numbered list, To-do, Quote, Callout, Code, Divider, Table, Toggle, Image, File, Decision, Decision to record, Date, Mention, Link to page.
3. Selecting text shows the formatting bar: Bold, Italic, Strike, Code, Highlight, Link, **Comment**, **Propose decision**.
4. Every block has a handle (on hover or focus; on phones a "⋮" at the block's start when the cursor is in it) with Turn into, Duplicate, Move up, Move down, Copy link to block, Comment, Propose decision, Delete. **Alt+Shift+Up/Down** moves the current block.
5. `@` opens a member picker and inserts a mention. `[[` opens a picker of pages, decisions and discussions and inserts a link chip; "Create page "<text>"" creates a child page and links it.
6. Pasting Markdown or rich text keeps supported formatting and drops the rest. Images pasted or dropped upload through the existing flow and ask for alt text.
7. The header shows the save state: "Saved", "Saving…", "Offline. Changes are kept in this tab." Closing the tab with unsaved changes asks first.

**F6. Templates**
1. **New page → From template** (or an empty page's chips) opens a gallery: built-in templates first, then workspace templates, each with a preview.
2. Choosing one creates the page with the template's content, title (with `{{date}}` as today's date in your time zone and `{{me}}` as your name) and icon.
3. A page's menu offers **Save as template** (name and description). Workspace templates are listed in the browser's Templates filter, where their creator or a manager can edit or delete them. Editing a template never changes pages already made from it.

**F7. Decisions in a page**
1. `/decision` opens a decision picker (search by question); the chosen decision is embedded as a card: type, question, status, outcome (when decided), owner, review progress ("2 of 3 approved"), revisit date. The card opens the decision.
2. Selecting text (or a block's handle) → **Propose decision** opens the decision form prefilled: question from the selection (up to 240 characters), source "From page <title>" with the quote. From a private page a notice says "This decision and the quote will be visible to everyone in <workspace>."
3. On **Propose**, the decision exists with the page as its source, and an embed of it appears right after the block the selection was in.
4. Below the page body, **Decisions from this page** lists proposed decisions whose source is this page and decisions embedded in it, with live status; the header shows "3 decisions · 1 decided".
5. A decision record shows **Pages**: "From <page>" (the source) and "Mentioned in" (pages that embed or link it).

**F8. Backlinks**
1. Below the page body, **Linked from** lists pages that link to or embed this page, with each page's icon, title and the linking block's text, limited to pages the reader can read.

**F9. Comment on a page**
1. Select text (or use a block's handle) → **Comment**. The side panel opens a new thread showing the quote; write a comment (Markdown, mentions) and **Comment**.
2. Commented text is highlighted (underline and background; never colour alone). Selecting the highlight opens its thread; the panel lists open threads in document order, with a **Resolved** tab.
3. Threads support replies, editing and deleting your own comments, **Resolve** and **Reopen**. When the commented text is deleted, the thread moves to "Detached" in the panel, keeping its quote.
4. On phones the panel is a bottom sheet; a comment count in the header opens it.

**F10. History**
1. **History** opens a panel listing versions newest first: time, authors ("Ada, Sam"), and a name for named versions; "Before restore" versions are labelled.
2. **Save version** names the current state.
3. Choosing a version shows it read-only, with **Compare with current** (changed blocks marked Added, Removed, Changed, and word changes within changed blocks) and **Restore this version** (editors).

**F11. Databases**
1. **New page → Database** creates a database page with a Title property and a Table view.
2. Column headers open a menu: rename, change type, sort, filter, hide, delete; **+** adds a property (name, type; select options with a label and a colour).
3. Cells edit in place (Enter to edit, Esc to cancel, arrows to move; the grid follows the ARIA grid pattern). **+ New** adds a row. A row's **Open** shows it as a page: properties at the top, then the editor.
4. **Board** view groups rows by a select, person or checkbox property; drag cards between columns, or **Move to…** in a card's menu. A "No value" column collects the rest.
5. Views (tabs above the table) are shared: name, type, filters (all must match), sorts (up to 3), grouping, hidden properties. Your last view of each database is remembered on your device.

**F12. Edit together**
1. Opening a page others are on shows their avatars in the header ("Ada and Sam are here", with "editing" or "viewing").
2. Their cursors and selections show in the text with a name label; text they type appears as they type.
3. Losing the connection shows "Offline. Changes are kept in this tab."; on reconnect changes sync both ways without a reload.
4. If your access changes to read-only, the editor becomes read-only with a notice; if you lose access, the page closes with "You no longer have access to this page."

**F13. Verify a page**
1. The owner or a manager chooses **Verify** in the header: for 30, 90, 180 or 365 days, or until a date.
2. The header shows "Verified by Ada · until 3 Apr 2027" (and "Edited since verified by 2 people" when relevant). **Re-verify** and **Remove verification** are in the same menu.
3. From 7 days before expiry the owner has a **Review page** item in "Needs you"; on the expiry day they get a notification and the badge reads "Needs review" for everyone.
4. When a page's owner leaves the workspace, managers see "Needs an owner" on it and in the browser's Needs review filter.

**F14. Meeting notes to decisions**
1. **New page → From template → Meeting notes** creates a page titled "Meeting notes {{date}}" with Attendees, Agenda, Notes, Decisions (a Decision to record block) and Action items (a to-do list).
2. While writing, decision lines are marked with a small "Decision" label and action items show their owner and due date as chips.
3. **From these notes** (header button, shown when the page has decision lines or action items) opens a panel: **Decisions** (each line with **Propose**, plus **Propose all**, and a checkbox "Ask attendees to review", attendees being the people mentioned in the Attendees block) and **Action items** (each with owner, due date and "Follow-up for": none or a decision from this page).
4. Proposing turns each line into an embed of the new proposal. Assigning an action item to a decision lists it under **Follow-ups** on that decision's record.
5. Owners of action items get a notification once; items due today or overdue (or new and unseen) show in their "Needs you" with **Done**; **My action items** (sidebar) lists all their open items. Ticking an item anywhere ticks it in the page for everyone.

## Functional requirements

| ID | Requirement | PRD goal | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Create a page. | 1 | Given a workspace member, when they create a page (top level, as a child of a page they can edit, or under Private), then it exists with them as creator and owner, Workspace access (Private under Private; a child of a Locked page is Locked), an empty title, and a PAGE_CREATED activity event unless private. |
| FR-2 | Page tree. | 1 | Given the pages a member can read, then the sidebar shows non-private, non-template, non-trashed pages as a tree ordered by position, and their own private pages under Private; expand state is remembered per device; the tree is keyboard operable (ARIA tree) and lazy-loads children beyond the first two levels. |
| FR-3 | Move and reorder. | 1 | Given a page the member can edit and a destination parent they can edit (or the top level), when they move it, then its parent and position change, it keeps its descendants, depth stays at most 10, a page cannot move under its own descendant, and private pages move only within the creator's private pages. Concurrent moves never lose a page or create a cycle. |
| FR-4 | Title and icon. | 1 | Given an editor, then the title is 0 to 200 characters (empty shows "Untitled") and the icon is one emoji or none; changes show live in the tree, breadcrumbs, links and embeds. |
| FR-5 | Access levels. | 1 | Given a page, then Workspace lets every member read and edit; Locked lets every member read and comment and lets the owner, page editors and managers edit; Private lets only the creator read and edit. Only the owner or a manager changes access (Private: only the creator), and every check happens on the server (FRD Permissions). |
| FR-6 | Page editors. | 1 | Given a Locked page, then its owner or a manager can add and remove up to 50 page editors (members of the workspace); removing a member from the workspace removes them as an editor. |
| FR-7 | Owner. | 1, 10 | Given a page, then it has an owner (initially the creator); the owner or a manager can hand ownership to another member who can read it; when the owner leaves the workspace the owner becomes empty and the page shows "Needs an owner" to managers. |
| FR-8 | Trash and restore. | 1 | Given a page the member can trash (owner, creator or manager; any editor for Workspace pages), when it is moved to the trash, then it and its descendants leave the tree, search, backlinks and pickers, a PAGE_ARCHIVED event is written (not for private), and links and embeds show "This page is in the trash"; Restore returns the whole subtree to its old parent (or the top level) with a PAGE_RESTORED event. |
| FR-9 | Purge. | 1 | Given a trashed page, then its owner or a manager can delete it forever (with its descendants, updates, versions, comments and attachments), and pages trashed more than 30 days ago are purged by the knowledge sweep. |
| FR-10 | Pages browser. | 1 | Given the browser, then it lists pages the member can read with icon, title, location, owner, last edited (who and when), access and verification, filtered by All, Created by me, Recently edited, Verified, Needs review, Templates or Trash, sorted by last edited, title or created, 50 per page. |
| FR-11 | Saved pages. | 1 | Given a page the member can read, then **Save** adds it to the existing Saved list (and unsaves), and a saved page that becomes unreadable leaves the list. |
| FR-12 | Search and Cmd-K. | 1, 12 | Given a search, then pages and database rows match by title (weight A) and text (weight B) when the searcher can read them and they are not trashed or templates, as type "Page" with location, icon, verified badge and a snippet; verified (not expired) pages rank higher (×1.2); the existing filters apply; Cmd-K lists pages by title and recently opened pages, and "New page". |
| FR-13 | Blocks. | 2 | Given the editor, then it supports paragraph, headings 1 to 3, bulleted, numbered and to-do lists (nestable), quote, callout (emoji and text), code block (with a language label), divider, table (header row, add and remove rows and columns), toggle (summary and content), image (with alt text and caption), file, decision embed, decision-to-record block, and inline bold, italic, strike, code, highlight, link, mention, page link, decision chip, discussion chip and date chip; anything else pasted is converted to the nearest block or dropped. |
| FR-14 | Markdown shortcuts and paste. | 2 | Given the shortcuts in F5, then each produces its block or mark; pasting Markdown, HTML or plain text produces the supported structure; pasted HTML never carries scripts, styles or unknown attributes (schema-only parsing). |
| FR-15 | Block menu. | 2 | Given `/` at the start of a block or after a space, then the block menu lists the items in F5 filtered by prefix and synonyms, is a listbox with the active option announced, works with Up, Down, Enter, Tab and Esc, and inserts or converts the block. |
| FR-16 | Block handle and moves. | 2 | Given a block, then its handle menu offers Turn into, Duplicate, Move up, Move down, Copy link to block, Comment, Propose decision and Delete; drag and drop reorders blocks; Alt+Shift+Up/Down moves the current block; every action is keyboard reachable and announced ("Moved up"). |
| FR-17 | Mentions. | 2, 12 | Given `@` and a member, then a mention chip is inserted; when the page is saved with a new mention of a member who can read the page, they get one PAGE_MENTION notification per block (never for private pages or for members who cannot read it). |
| FR-18 | Links between records. | 2, 4 | Given `[[`, then the picker searches pages, decisions and discussions the member can read and inserts a chip that shows the target's current title (or question) and opens it; "Create page" creates a child page and links it. A chip to an unreadable or trashed page shows "Page unavailable" or "In the trash". |
| FR-19 | Images and files. | 2 | Given the existing upload flow and quota, then images (shown inline, max 10 MB) and files (shown as a file card) can be added by the menu, paste or drop; images prompt for alt text (can be marked decorative); deleting the block keeps the attachment until the page is purged or the next version thinning no longer references it. |
| FR-20 | Saving. | 2, 9 | Given edits, then they are saved to the server within 2 seconds while alone and 1 second while others are present, the header shows Saved, Saving or Offline accurately, a reload after "Saved" loses nothing, and closing with unsaved changes asks first. |
| FR-21 | Size limits. | 2 | Given a page, then it holds at most 200,000 characters of text and 2 MB of document state; beyond either, further changes are refused with "This page is too large. Split it into smaller pages." and nothing already saved is lost. |
| FR-22 | Reading and block links. | 2 | Given a reader who cannot edit, then the page renders read-only with live changes; given a link to a block (`#b-<id>`), then the page scrolls to the block and highlights it briefly. |
| FR-23 | Built-in templates. | 3 | Given the gallery, then Proposal, Meeting notes, Project spec, Retrospective, One-on-one and Weekly update are offered with a preview; Proposal ends with a "Decisions this proposal asks for" section containing a Decision to record block. |
| FR-24 | New page from a template. | 3 | Given a template, when a member creates a page from it, then the page has the template's content (copied, new block ids), icon and title with `{{date}}` (the member's local date, "31 Dec 2026") and `{{me}}` (their name) filled in, and remembers which template it came from. |
| FR-25 | Workspace templates. | 3 | Given a page the member can read, when they save it as a template with a name (1 to 80) and an optional description (up to 200), then a template exists (a page marked as a template, Workspace access, not in the tree or search); its creator and managers can edit (as a page), rename and delete it; up to 100 per workspace. |
| FR-26 | Template chips. | 3 | Given an empty page (no content, no title), then up to three template chips and "More templates…" show under the title and disappear once the page has content. |
| FR-27 | Backlinks. | 4 | Given a page, then **Linked from** lists distinct pages whose current content links to or embeds it, with the linking block's text (first 140 characters), only those the reader can read and not trashed, updated within 5 seconds of a change to a linking page. |
| FR-28 | Decision embed. | 5 | Given a decision in the workspace, when it is embedded, then the card shows its current type, question, status, outcome (decided), owner, review progress and revisit date; a superseded decision shows "Superseded by <question>" linking to the replacement; a deleted one shows "This decision was deleted". The card updates within 5 seconds of any change to the decision without a refresh. |
| FR-29 | Decision chips. | 5 | Given `[[` and a decision, then an inline chip shows its status and question and counts as a reference (FR-33). |
| FR-30 | Propose from a page. | 5 | Given a reader and a selection of 1 to 1,000 characters inside one block (or a whole block from its handle), when they propose and the decision is created, then it has `sourcePageId`, `sourcePageBlockId` and `sourceQuote`, its record shows "From page <title>" linking to the page and block (or "From a private page" for anyone but the page's creator), a DECISION_PROPOSED_FROM_PAGE event is written (its summary names the page only if not private), and an embed of the decision is inserted immediately after the source block by the server, also on Locked pages. |
| FR-31 | Decisions from this page. | 5 | Given a page, then the section lists decisions sourced from it and decisions embedded in it (each once), with status and owner, live; the header shows the count and how many are decided. |
| FR-32 | Pages on a decision. | 4, 5 | Given a decision record, then **Pages** shows its source page (when the viewer can read it) and the pages that embed or link to it (readable, not trashed), live. |
| FR-33 | References are derived from content. | 4, 5 | Given a page's saved content, then its references (page links, decision embeds and chips, discussion chips, mentions) are recomputed within 5 seconds of a change, so removing a link removes the backlink; references from private pages are visible only to their creator. |
| FR-34 | Comment threads. | 6 | Given a reader and a selection (or a block), when they comment (1 to 4,000 characters of Markdown), then a thread exists anchored to that range with its quote (up to 300 characters), the range is highlighted for every reader, and the thread shows in the panel in document order. |
| FR-35 | Replies, edits and deletion. | 6 | Given a thread, then readers reply; authors edit (showing "(edited)") and delete their comments ("This comment was deleted."); a thread whose comments are all deleted disappears. |
| FR-36 | Resolve and reopen. | 6 | Given a thread, then its creator or any editor resolves it (highlight removed, moves to Resolved, shows who resolved it) and reopens it. |
| FR-37 | Anchors survive edits. | 6 | Given edits before, after or inside a commented range, then the highlight follows the text; given the range's text deleted entirely, then the thread is Detached and keeps its quote; restoring a version that brings the text back re-attaches it. |
| FR-38 | Comment notifications. | 6, 12 | Given a new comment, then the page owner and the thread's earlier participants get PAGE_COMMENT (one per thread until read), mentioned members who can read the page get PAGE_MENTION; never the author, never for unreadable pages. |
| FR-39 | Automatic versions. | 7 | Given a page being edited, then a version is kept after each 10 minutes with changes and when the editing session ends (no change for 2 minutes and no editor present), recording the authors whose changes it contains. |
| FR-40 | Named versions. | 7 | Given an editor, when they save a version with a name (1 to 80), then a named version exists of the current state; a PAGE_VERSION_NAMED event is written (not for private pages). |
| FR-41 | View and compare. | 7 | Given a reader and a version, then it renders read-only; **Compare with current** lists blocks Added, Removed and Changed (matched by block id) with word changes inside changed blocks, in text (not colour alone). |
| FR-42 | Restore. | 7 | Given an editor and a version, when they restore it, then a "Before restore" version of the current state is kept first, the page content becomes the version's content for every open copy within 2 seconds, comments re-attach where their text returns, and the restore is recorded as a version by the restorer. |
| FR-43 | Version retention. | 7 | Given automatic versions, then all from the last 24 hours, the latest per day for 30 days and the latest per week after that are kept, plus every named and "Before restore" version, at most 300 per page (oldest automatic first). |
| FR-44 | Create a database. | 8 | Given a member who can create a page there, when they create a database, then a database page exists with a Title property and a Table view named "Table", and a DATABASE_CREATED event (not private). |
| FR-45 | Properties. | 8 | Given a database editor, then they add, rename, reorder, hide and delete up to 30 properties of type title (exactly one), text (up to 2,000), number, select and multi-select (up to 50 options, each a label up to 60 and a colour, shown with its label), person, date (day, optional time), checkbox, URL, decision, created time and last edited time (read-only); changing a type converts values where possible (text ↔ number, select ↔ multi-select ↔ text) and clears the rest after a confirmation stating how many cells change. |
| FR-46 | Rows. | 8 | Given a database editor, then they add rows (up to 1,000 per database), edit cells (values validated against the property type), reorder rows (when no sort applies), open a row as a page with its properties above the editor, and move rows to the trash with the page rules. |
| FR-47 | Cell edits never collide. | 8 | Given two people editing different cells of one row at the same time, then both changes are kept; editing the same cell keeps the last write, and both see the result within 2 seconds. |
| FR-48 | Table view. | 8 | Given a table view, then rows show with one column per visible property, cells are editable in place with the keyboard (ARIA grid), sorts (up to 3) and filters (up to 10, all must match; operators per type: text contains, is, is empty; number =, ≠, <, >, is empty; select is, is not, is empty; multi-select contains; person is, is me; date before, after, on, is empty, relative "past week" and "next week"; checkbox is; decision status is) apply on the server, 100 rows at a time. |
| FR-49 | Board view. | 8 | Given a board view grouped by a select, person or checkbox property, then each value is a column (in option order) plus "No value"; moving a card (drag or Move to…) sets the property; cards show the title and up to three chosen properties. |
| FR-50 | Saved views. | 8 | Given a database, then editors create, rename, reorder and delete up to 20 shared views (table or board, filters, sorts, grouping, hidden properties); every reader can use them; the last view each person opened is remembered on their device. |
| FR-51 | Decision property. | 5, 8 | Given a Decision property, then a cell holds one decision of the workspace chosen with the decision picker and shows its status and question live; filtering by decision status works. |
| FR-52 | Simultaneous editing. | 9 | Given two or more editors of a page, when they type at the same time (including in the same block), then every editor sees the others' changes within 1 second (p95) with the live driver and within 6 seconds in the polling fallback, and all copies and the server converge to the same content; no acknowledged change is ever lost. |
| FR-53 | Who is here. | 9 | Given a page open by others, then the header lists them with avatar, name and "editing" or "viewing" (text, not only colour), updated within 5 seconds of joining or leaving; joining and leaving are announced politely at most once per 10 seconds. |
| FR-54 | Cursors. | 9 | Given editors in the same page, then each one's caret and selection show with a name label in a colour that meets 3:1 contrast against the page in both themes; cursors are hidden from assistive technology. |
| FR-55 | Offline and reconnect. | 9 | Given a lost connection, then the editor keeps working, unsent changes are kept in the tab and sent on reconnect, changes made by others meanwhile arrive, and the save state reads Offline until synced. |
| FR-56 | Server authority. | 9 | Given a change sent to the server, then it is accepted only from an editor of the page (re-checked on every send), only if it decodes and the resulting content fits the page schema and size limits, and is stored before it is relayed; browsers apply document changes only when they came from the server. |
| FR-57 | Losing access while editing. | 9 | Given an editor whose access becomes read-only, then their next send is refused and the editor becomes read-only within 5 seconds with "You can now only read this page."; given a reader who loses access, then the page closes within 5 seconds with "You no longer have access to this page." and they stop receiving its changes. |
| FR-58 | Collaboration fallback. | 9 | Given no live driver (or a live outage), then editing still saves and others' changes arrive by polling every 4 seconds while visible; a banner says "Live editing is limited. Changes from others appear within a few seconds."; cursors are not shown. |
| FR-59 | Verify. | 10 | Given the owner or a manager, when they verify a page for 30, 90, 180 or 365 days or until a date (1 to 730 days ahead), then it records who verified it, when and until when, shows the badge everywhere the page shows (tree, browser, search, links), and writes PAGE_VERIFIED (not private). Private pages cannot be verified. |
| FR-60 | Expiry and review. | 10 | Given a verified page, then from 7 days before expiry its owner has a PAGE_REVIEW item in "Needs you"; on the expiry day (owner's time zone) they get one PAGE_VERIFICATION_DUE notification (within the sweep interval), and the badge shows "Needs review" to everyone from then until re-verified or removed. |
| FR-61 | Edited since verified. | 10 | Given edits after verification, then the badge adds "Edited since verified by N people" (distinct editors other than the verifier since the verification time). |
| FR-62 | Re-verify and remove. | 10 | Given a verified or expired page, then the owner or a manager re-verifies (new period) or removes verification. |
| FR-63 | Needs an owner. | 7, 10 | Given a page whose owner left, then its verification is cleared, managers see "Needs an owner" on it and in the Needs review filter, and any manager can assign an owner. |
| FR-64 | Meeting notes template. | 11 | Given the Meeting notes template, then the page has the date in its title, an Attendees paragraph (mentions), Agenda, Notes, Decisions with a Decision to record block, and Action items with an empty to-do. |
| FR-65 | Decision lines. | 11 | Given a page, then its decision lines are Decision to record blocks and paragraphs or list items whose text starts with "Decision:", "Decided:" or "Agreed:" (case-insensitive, after optional spaces); each shows a "Decision" label in the editor; a line already proposed (an embed follows it, created by FR-30 or FR-66) is not listed again. |
| FR-66 | Propose from notes. | 11 | Given **From these notes**, when the member proposes one line or all lines, then each becomes a proposal (question = the line without its prefix, up to 240 characters; source = page, block and line), with review requests to the chosen attendees who are workspace members when "Ask attendees to review" is on, and each line is followed by the embed; proposing all is one action that creates each once even if pressed twice. |
| FR-67 | Action items. | 11 | Given a to-do block, then its owner is the first member mentioned in it and its due date is the first date chip in it; owners, due dates and done state are tracked within 5 seconds of a change; an action item without an owner is listed as "No owner" in the panel. |
| FR-68 | Follow-ups for a decision. | 5, 11 | Given an action item and a decision sourced from or embedded in the same page, when a member sets "Follow-up for" that decision, then the link is stored in the page content, and the decision record's **Follow-ups** lists the item with owner, due date and done state, live. |
| FR-69 | Assigned action items. | 11, 12 | Given an action item with an owner, then the owner gets one PAGE_TASK_ASSIGNED notification (when first assigned to them, if they can read the page); "Needs you" shows a PAGE_TASK item while it is open and either due today or overdue or not yet seen; **My action items** lists all their open items by due date; **Done** from either ticks the to-do in the page for every open copy. |
| FR-70 | Activity events. | 12 | Given a page created, trashed, restored, verified, a named version saved, a database created, or a decision proposed from a page, then one activity event is written in the same transaction (none for private pages and none per edit) and shows in the activity feed. |
| FR-71 | Notifications. | 12 | Given PAGE_MENTION, PAGE_COMMENT, PAGE_TASK_ASSIGNED and PAGE_VERIFICATION_DUE, then each respects notification kinds and workspace levels (all four count as "involves me"), links to the page (and block or thread), and is never sent to someone who cannot read the page. |
| FR-72 | Live updates. | 12 | Given any screen in F1 to F14 open in two tabs or by two people, when a change in this FRD happens in one, then the other updates within 1 second for page content (live driver) and 5 seconds for everything else, without a refresh, keeping drafts, selection and scroll; a private page's notices reach only its creator. |
| FR-73 | Losing workspace access. | 12 | Given a member removed from a workspace, then they stop receiving its page notices and channels (existing revocation), are removed as page editor, pages they own lose their owner (FR-63), action items stay with "Former owner" shown until reassigned, and their private pages there become unreadable until they rejoin. |
| FR-74 | Export and erasure. | 12 | Given an account export, then it includes pages the member created (Markdown with front matter: title, location, access, created, last edited), their private pages, their page comments, their named versions (names and dates), databases they created (CSV per database) and their action items; a page's menu offers **Export as Markdown** and databases **Export as CSV** for any reader; given erasure, then pages they created stay with the creator shown as "Former member", their private pages are purged, their comments stay as "Former member", mentions of them in page content read "Former member", and they are removed from version authors, page editors and action-item owners. |
| FR-75 | Landing pages and changelog. | 12 | Given the release, then the Features page describes the H4 features, the Roadmap shows H4 as shipped and H5 next, and the Changelog has an entry. |

## Non-functional requirements

| ID | Requirement | Measure |
| --- | --- | --- |
| NFR-1 | Additive data change. | One migration (`20270101_knowledge`) that only adds tables, columns, enum values and relaxed CHECKs (attachments gain a page target; decisions gain a page source); existing data reads unchanged. Tested on a copy of the seed. |
| NFR-2 | Private stays private. | No title, text, id or reference of a private page appears in search, Cmd-K, backlinks, decision "Pages", activity, notices on `ws:` channels, notifications or exports of anyone but its creator (real-database tests assert each path). |
| NFR-3 | Fast enough. | Opening a 50 KB page: `pageDoc.session` under 250 ms p95; `pageDoc.push` under 150 ms p95; `page.tree` with 500 pages under 200 ms p95; `database.rows` over 1,000 rows with 3 filters and 2 sorts under 300 ms p95 (seeded, in CI). Remote keystroke to screen under 1 s p95 with the local driver (Playwright). |
| NFR-4 | Accessible. | New screens pass WCAG 2.2 AA in light and dark (automated check, 0 violations). The editor is `role="textbox"` with `aria-multiline` and a label; the block menu, mention and link pickers are listboxes; the tree and the table follow the ARIA tree and grid patterns; every block action has a keyboard path; collaborators joining and leaving and save errors are announced politely; targets at least 24 by 24 px. |
| NFR-5 | Responsive. | Every new screen works at 390, 820 and 1440 px without horizontal page scroll (wide tables and boards scroll inside their own region); on phones the formatting bar sits above the keyboard (visual viewport), the block handle opens from "⋮", comments and history are bottom sheets. |
| NFR-6 | Convergence. | A test drives three simulated editors making random concurrent edits (inserts, deletes, formatting, block moves) through the real push and relay code, with delays and reordering; all copies and the server's derived content end identical, every acknowledged change is present. |
| NFR-7 | Permissions on the server. | Every query and mutation checks workspace membership and page access on the server (tested per access level and role); hidden buttons are never the only guard; private pages answer NOT_FOUND to others. |
| NFR-8 | $0 and licences. | Only free plans (PRD table); new dependencies limited to MIT-licensed Tiptap 3 packages, `yjs`, `y-protocols` and `fractional-indexing`; a CI test fails if any `@tiptap/*` package installed is not MIT or if a Tiptap Pro registry is configured. |
| NFR-9 | Rate limits. | Shared limiter budgets per member per minute: page create 30, page update (title, icon, move, access) 120, doc push 240, doc pull 120, awareness relay (local driver) 120, comment 60, version name 20, restore 10, database schema 60, cell edits 300, row create 120, view changes 60, verify 30, propose from notes 20, task done 60, template changes 20. |
| NFR-10 | Ably budget guard. | Doc relay only when another reader is present (the sender's awareness view); edits batched at 400 ms when others are present and 2 s alone; cursor messages at most once a second plus a 15-second heartbeat; one channel per open page; all rates are constants in `lib/pages/limits.ts`. |
| NFR-11 | Encrypted relay. | Document changes and awareness on page channels are AES-GCM encrypted with a per-page key derived from `JWT_SECRET` (HKDF); keys are issued only to readers through a checked query; Ably sees ciphertext and ids only. |
| NFR-12 | Bounded storage. | The update log is compacted into the snapshot at 100 updates or 256 KB; versions are stored compressed and thinned (FR-43); a page's state is capped (FR-21); purge removes everything of a page. |
| NFR-13 | Trusted callers only. | The knowledge sweep route requires `DIGEST_RUN_SECRET`; server edits to page content (embeds, ticks, restores, erasure) go through the same store and relay as browser changes. |

## Permissions

| Action | Member (reader of a Workspace page) | Reader of a Locked page | Editor (Locked) | Owner | Manager | Creator of a Private page |
| --- | --- | --- | --- | --- | --- | --- |
| Read, see history, comment, propose decision, export | Yes | Yes | Yes | Yes | Yes (not others' private pages) | Yes |
| Edit content, title, icon; move; add child pages | Yes | No | Yes | Yes | Yes (not others' private pages) | Yes |
| Restore a version, save a named version | Yes | No | Yes | Yes | Yes | Yes |
| Trash and restore from trash | Yes | No | No | Yes | Yes | Yes |
| Delete forever | No | No | No | Yes | Yes | Yes |
| Change access, page editors, owner | No | No | No | Yes | Yes | Yes (Publish to workspace) |
| Verify, re-verify, remove verification | No | No | No | Yes | Yes | No (private pages cannot be verified) |
| Database properties and views | Yes (database editors) | No | Yes | Yes | Yes | Yes |
| Resolve and reopen comment threads | Editors and the thread's creator | Thread creator | Yes | Yes | Yes | Yes |
| Edit or delete a comment | Own | Own | Own | Own | Own; delete any on pages they can read | Own |
| Save as template; edit or delete a workspace template | Save: any reader; edit/delete: template creator | — | — | — | Any template | — |
| Tick an action item | Its owner and editors | Its owner | Yes | Yes | Yes | Yes |

## States and copy

Access labels and explanations: "Workspace: everyone in <workspace> can read and edit." · "Locked: everyone can read and comment; only the owner and page editors can edit." · "Private: only you can see this page."

Save state: "Saved" · "Saving…" · "Offline. Changes are kept in this tab." · "Not saved. Retry" (after a refused change, with the reason).

Badges: "Verified by Ada · until 3 Apr 2027" · "Needs review" · "Edited since verified by 2 people" · "Needs an owner" · "Template" · "In the trash".

Presence: "Ada is here" · "Ada and Sam are here" · "Ada, Sam and 3 others are here"; per person "editing" or "viewing".

Empty states:
- Empty page: "Press / for blocks, or start from a template."
- Pages section, none: "No pages yet. Create one for a proposal, a runbook or meeting notes."
- Linked from, none: "No pages link here yet. Type [[ in another page to link it."
- Decisions from this page, none: "No decisions yet. Select text and choose Propose decision."
- Comments, none: "No comments. Select text and choose Comment."
- History, none: "No versions yet. Versions are kept as the page is edited."
- Database, no rows: "No rows yet. Choose + New to add one."
- My action items, none: "Nothing assigned to you. Action items are to-dos with your @name in a page."
- From these notes, none: "No decision lines or action items found. Start a line with "Decided:" or add a to-do with an @owner."

Errors and notices:
- Too large: "This page is too large. Split it into smaller pages."
- Read-only now: "You can now only read this page."
- Lost access: "You no longer have access to this page."
- Private propose: "This decision and the quote will be visible to everyone in <workspace>."
- Limited live: "Live editing is limited. Changes from others appear within a few seconds."
- Type change: "Changing Priority to Number clears 4 values that aren't numbers."
- Move refused: "A page can't be moved inside itself." / "Pages can be nested 10 levels deep."
- Template limit: "This workspace has 100 templates. Delete one to add another."
- Database limit: "This database has 1,000 rows, the most it can hold."
- Unavailable link: "Page unavailable" · "In the trash" · "This decision was deleted".

## Out of scope

- Public publishing and guest access (H7); synced blocks; inline database views, relations, rollups, formulas, calendar, timeline and gallery views; page covers; a table of contents rail; comment reactions; reminders on pages; Markdown links in discussions and decisions counted as backlinks; imports; AI writing and summaries (H6); offline editing across reloads; a tasks product (H5). Several are on the TDD's January list.

## Traceability

| PRD goal | FRs and NFRs |
| --- | --- |
| 1. Pages | FR-1 to FR-12, NFR-2, NFR-7 |
| 2. Block editor | FR-13 to FR-22, NFR-4, NFR-5 |
| 3. Templates | FR-23 to FR-26 |
| 4. Backlinks | FR-18, FR-27, FR-32, FR-33 |
| 5. Decisions in pages | FR-28 to FR-33, FR-51, FR-68 |
| 6. Block comments | FR-34 to FR-38 |
| 7. History | FR-39 to FR-43, NFR-12 |
| 8. Databases | FR-44 to FR-51, NFR-3 |
| 9. Collaborative editing | FR-20, FR-52 to FR-58, NFR-3, NFR-6, NFR-10, NFR-11 |
| 10. Verified pages | FR-59 to FR-63 |
| 11. Meeting notes to decisions | FR-64 to FR-69 |
| 12. Live, accessible, searchable, private | FR-70 to FR-75, NFR-1, NFR-2, NFR-4, NFR-5, NFR-7, NFR-8, NFR-9, NFR-13 |
