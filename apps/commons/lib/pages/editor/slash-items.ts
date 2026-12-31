import type { Editor, Range } from "@tiptap/core";

// The block menu's items (knowledge FRD, FR-15, F5): typed after "/", filtered
// by prefix and synonyms, inserting or converting a block.
//
// Row 3 owns this file after row 1 and keeps the slot list. An item inserts
// or turns the current block into `block`; an item that needs more (a picker,
// an upload) brings its own `run`, which the editor calls after removing the
// typed "/query".
export type SlashContext = {
  workspaceId: string;
  pageId: string;
  // Opens the file picker for an image or a file block (FR-19).
  pickFile: (kind: "image" | "file") => void;
  // The next "[[" picker embeds a decision as a card (FR-28).
  pickDecision?: () => void;
};

export type SlashItem = {
  id: string;
  label: string;
  // Extra words that match (synonyms).
  keywords: string;
  group: "Basic" | "Lists" | "Media" | "Commons" | "Advanced";
  // The block type it inserts or turns the current block into.
  block: string;
  // A short line under the label.
  hint?: string;
  run?: (editor: Editor, context: SlashContext) => void;
};

export const SLASH_GROUPS: SlashItem["group"][] = ["Basic", "Lists", "Media", "Commons", "Advanced"];

export const SLASH_ITEMS: SlashItem[] = [
  { id: "text", label: "Text", keywords: "paragraph plain body", group: "Basic", block: "paragraph", hint: "Plain writing" },
  { id: "h1", label: "Heading 1", keywords: "title h1 big #", group: "Basic", block: "heading:1", hint: "Section title" },
  { id: "h2", label: "Heading 2", keywords: "subtitle h2 ##", group: "Basic", block: "heading:2", hint: "Smaller section" },
  { id: "h3", label: "Heading 3", keywords: "h3 ###", group: "Basic", block: "heading:3", hint: "Subsection" },
  { id: "quote", label: "Quote", keywords: "blockquote citation >", group: "Basic", block: "blockquote", hint: "A quotation" },
  { id: "callout", label: "Callout", keywords: "note tip warning info box", group: "Basic", block: "callout", hint: "Text with an emoji" },
  { id: "divider", label: "Divider", keywords: "horizontal rule line separator hr ---", group: "Basic", block: "horizontalRule", hint: "A line between sections" },
  { id: "bullet", label: "Bulleted list", keywords: "unordered ul bullets -", group: "Lists", block: "bulletList", hint: "A simple list" },
  { id: "numbered", label: "Numbered list", keywords: "ordered ol numbers 1.", group: "Lists", block: "orderedList", hint: "Steps in order" },
  { id: "todo", label: "To-do", keywords: "task checkbox check action item []", group: "Lists", block: "taskList", hint: "Track tasks; @name an owner" },
  { id: "toggle", label: "Toggle", keywords: "details collapse expand disclosure", group: "Lists", block: "details", hint: "Hide content under a summary" },
  { id: "image", label: "Image", keywords: "picture photo screenshot png jpg upload", group: "Media", block: "image", hint: "Upload an image" },
  { id: "file", label: "File", keywords: "attachment pdf document upload", group: "Media", block: "fileBlock", hint: "Upload a file" },
  { id: "mention", label: "Mention", keywords: "person member people user @", group: "Commons", block: "mention", hint: "Notify a member" },
  { id: "link", label: "Link to page", keywords: "page decision discussion reference [[ backlink", group: "Commons", block: "pageLink", hint: "Link a page, decision or discussion" },
  // H4 slots (slash items): knowledge rows replace their own placeholder with one line.
  { id: "decision", label: "Decision", keywords: "embed record proposal", group: "Commons", block: "decisionEmbed", hint: "Embed a decision as a live card" },
  { id: "decision-draft", label: "Decision to record", keywords: "decide agreed", group: "Commons", block: "decisionDraft" }, { id: "date", label: "Date", keywords: "due when day", group: "Commons", block: "dateChip" },
  // /H4 slots
  { id: "code", label: "Code", keywords: "code block snippet pre ```", group: "Advanced", block: "codeBlock", hint: "Code with a language label" },
  { id: "table", label: "Table", keywords: "grid rows columns spreadsheet", group: "Advanced", block: "table", hint: "Rows and columns" },
];

// Items whose label or keywords have a word starting with the query, label
// matches first, in menu order otherwise (FR-15).
export function filterSlashItems(items: readonly SlashItem[], query: string): SlashItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...items];
  const words = (value: string) => value.toLowerCase().split(/\s+/).filter(Boolean);
  const score = (item: SlashItem) => {
    const label = item.label.toLowerCase();
    if (label.startsWith(needle)) return 0;
    if (words(item.label).some((word) => word.startsWith(needle))) return 1;
    if (words(item.keywords).some((word) => word.startsWith(needle))) return 2;
    if (label.replace(/[^a-z0-9]/g, "").startsWith(needle.replace(/[^a-z0-9]/g, "")) && needle.replace(/[^a-z0-9]/g, "")) return 1;
    return -1;
  };
  return items
    .map((item, index) => ({ item, index, score: score(item) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.item);
}

const today = () => new Date().toISOString().slice(0, 10);

// Inserts the item's block, or turns the current block into it.
export function runSlashItem(editor: Editor, range: Range, item: SlashItem, context: SlashContext): void {
  const chain = editor.chain().focus().deleteRange(range);
  if (item.run) {
    chain.run();
    item.run(editor, context);
    return;
  }
  const [block, level] = item.block.split(":");
  switch (block) {
    case "paragraph": chain.setParagraph().run(); return;
    case "heading": chain.setHeading({ level: Number(level) as 1 | 2 | 3 }).run(); return;
    case "blockquote": chain.setParagraph().toggleBlockquote().run(); return;
    case "callout": chain.setParagraph().wrapIn("callout").run(); return;
    case "horizontalRule": chain.setHorizontalRule().run(); return;
    case "bulletList": chain.toggleBulletList().run(); return;
    case "orderedList": chain.toggleOrderedList().run(); return;
    case "taskList": chain.toggleTaskList().run(); return;
    case "details": chain.setDetails().run(); return;
    case "codeBlock": chain.setCodeBlock().run(); return;
    case "table": chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); return;
    case "image": chain.run(); context.pickFile("image"); return;
    case "fileBlock": chain.run(); context.pickFile("file"); return;
    // The pickers open on their trigger characters.
    case "mention": chain.insertContent("@").run(); return;
    case "pageLink": chain.insertContent("[[").run(); return;
    // "Decision" opens the picker for decisions only; choosing embeds the card.
    case "decisionEmbed":
      if (context.pickDecision) { context.pickDecision(); chain.insertContent("[[").run(); return; }
      chain.run(); return;
    case "dateChip": chain.insertContent([{ type: "dateChip", attrs: { date: today() } }, { type: "text", text: " " }]).run(); return;
    default: {
      // A block a later row adds without its own run: a text block becomes
      // it, anything else is inserted empty.
      const type = editor.schema.nodes[block ?? ""];
      if (!type) { chain.run(); return; }
      if (type.isTextblock) chain.setNode(type.name).run();
      else chain.insertContent({ type: type.name }).run();
    }
  }
}
