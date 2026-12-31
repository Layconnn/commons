"use client";

import {
  AtSign, CheckSquare, ChevronRight, Code2, FileText, Heading1, Heading2, Heading3, Image as ImageIcon, Lightbulb,
  Link2, List, ListOrdered, Minus, Paperclip, Pilcrow, Quote, Sparkles, Table,
} from "lucide-react";
import type { ReactNode } from "react";

import { filterSlashItems, runSlashItem, SLASH_GROUPS, SLASH_ITEMS, type SlashContext, type SlashItem } from "@/lib/pages/editor/slash-items";
import type { SuggestionHub } from "@/lib/pages/editor/suggestions";
import { SuggestionList, useSuggestion } from "./SuggestionList";

// The block menu (knowledge FRD, FR-15, F5): "/" lists the blocks, filtered
// by prefix and synonyms as you type, grouped, keyboard first.

const ICONS: Record<string, ReactNode> = {
  text: <Pilcrow size={14} />, h1: <Heading1 size={14} />, h2: <Heading2 size={14} />, h3: <Heading3 size={14} />,
  quote: <Quote size={14} />, callout: <Lightbulb size={14} />, divider: <Minus size={14} />, bullet: <List size={14} />,
  numbered: <ListOrdered size={14} />, todo: <CheckSquare size={14} />, toggle: <ChevronRight size={14} />,
  image: <ImageIcon size={14} />, file: <Paperclip size={14} />, mention: <AtSign size={14} />, link: <Link2 size={14} />,
  code: <Code2 size={14} />, table: <Table size={14} />,
};

const groupRank = (item: SlashItem) => SLASH_GROUPS.indexOf(item.group);

export function slashOptions(query: string, uploads: boolean): SlashItem[] {
  const items = SLASH_ITEMS.filter((item) => uploads || (item.block !== "image" && item.block !== "fileBlock"));
  const matches = filterSlashItems(items, query);
  // Grouped while browsing; best match first once the member types.
  return query.trim() ? matches : [...matches].sort((a, b) => groupRank(a) - groupRank(b));
}

export function SlashMenu({ hub, context, uploads }: { hub: SuggestionHub; context: SlashContext; uploads: boolean }) {
  const snapshot = useSuggestion(hub, "slash");
  if (!snapshot) return null;
  const items = slashOptions(snapshot.query, uploads);
  const grouped = !snapshot.query.trim();
  return <SuggestionList
    snapshot={snapshot}
    hub={hub}
    label="Blocks"
    options={items.map((item) => ({ id: item.id, label: item.label, hint: item.hint, icon: ICONS[item.id] ?? (item.group === "Commons" ? <Sparkles size={14} /> : <FileText size={14} />), group: grouped ? item.group : undefined }))}
    onChoose={(index) => {
      const item = items[index];
      if (item) snapshot.command({ run: (editor: Parameters<typeof runSlashItem>[0], range: Parameters<typeof runSlashItem>[1]) => runSlashItem(editor, range, item, context) });
    }}
    footer={<span>↑↓ to move · Enter to insert · Esc to close</span>}
  />;
}
