// The block menu's items (knowledge FRD, FR-15, F5): typed after "/", filtered
// by prefix and synonyms, inserting or converting a block.
//
// Row 1 ships the type and the slot list; row 3 owns this file after row 1,
// adds the core items and keeps the slot list.
export type SlashItem = {
  id: string;
  label: string;
  // Extra words that match (synonyms).
  keywords: string;
  group: "Basic" | "Lists" | "Media" | "Commons" | "Advanced";
  // The block type it inserts or turns the current block into.
  block: string;
};

export const SLASH_ITEMS: SlashItem[] = [
  // H4 slots (slash items): knowledge rows replace their own placeholder with one line.
  // H4 row 5: { id: "decision", label: "Decision", keywords: "embed record proposal", group: "Commons", block: "decisionEmbed" },
  // H4 row 11: { id: "decision-draft", label: "Decision to record", keywords: "decide agreed", group: "Commons", block: "decisionDraft" }, { id: "date", label: "Date", keywords: "due when day", group: "Commons", block: "dateChip" },
  // /H4 slots
];
