"use client";

import type { PickTarget } from "@repo/validators/page";
import type { Editor, Range } from "@tiptap/core";
import { CircleDot, FileText, MessagesSquare, Plus } from "lucide-react";
import { useEffect, useState } from "react";

import type { SuggestionHub } from "@/lib/pages/editor/suggestions";
import { trpc } from "@/lib/trpc/api-client";
import { SuggestionList, useSuggestion, type SuggestionOption } from "./SuggestionList";

// "[[" in a page (knowledge FRD, FR-18, F5): pages, decisions and discussions
// the member can read (pageLink.pickTargets, checked on the server), and
// "Create page "<text>"", which makes a child page and links it. Choosing
// inserts a chip that always shows the target's current title.

const CHIP: Record<PickTarget["kind"], { type: string; attr: string }> = {
  page: { type: "pageLink", attr: "pageId" },
  decision: { type: "decisionChip", attr: "decisionId" },
  discussion: { type: "discussionChip", attr: "discussionId" },
};

const KIND_LABEL: Record<PickTarget["kind"], string> = { page: "Pages", decision: "Decisions", discussion: "Discussions" };

export function insertChip(editor: Editor, range: Range, target: Pick<PickTarget, "kind" | "id">) {
  const chip = CHIP[target.kind];
  editor.chain().focus().deleteRange(range).insertContent([{ type: chip.type, attrs: { [chip.attr]: target.id } }, { type: "text", text: " " }]).run();
}

export function LinkPicker({ hub, workspaceId, pageId, canCreate, onError }: {
  hub: SuggestionHub;
  workspaceId: string;
  pageId: string;
  // Editors of the page can make a child page from the picker.
  canCreate: boolean;
  onError: (message: string) => void;
}) {
  const snapshot = useSuggestion(hub, "link");
  const query = (snapshot?.query ?? "").replace(/\]+$/, "").trim().slice(0, 200);
  const [debounced, setDebounced] = useState(query);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 180);
    return () => window.clearTimeout(timer);
  }, [query]);
  const targets = trpc.pageLink.pickTargets.useQuery({ workspaceId, query: debounced, pageId, take: 8 }, { enabled: Boolean(snapshot), staleTime: 10_000, retry: false });
  const create = trpc.page.create.useMutation();
  if (!snapshot) return null;

  const items = targets.data ?? [];
  const options: SuggestionOption[] = items.map((target) => ({
    id: `${target.kind}:${target.id}`,
    label: target.title,
    hint: target.hint,
    group: KIND_LABEL[target.kind],
    icon: target.icon ? <span>{target.icon}</span> : target.kind === "page" ? <FileText size={14} /> : target.kind === "decision" ? <CircleDot size={14} /> : <MessagesSquare size={14} />,
  }));
  const offerCreate = canCreate && query.length > 0;
  if (offerCreate) options.push({ id: "create", label: `Create page "${query}"`, hint: "A new page inside this one", group: "New", icon: <Plus size={14} /> });

  const status = targets.isLoading || debounced !== query ? "Searching…" : targets.isError ? "Links could not be loaded." : query ? "Nothing matches. Keep typing or create a page." : "No pages, decisions or discussions yet.";

  return <SuggestionList
    snapshot={snapshot}
    hub={hub}
    label="Link to"
    status={status}
    options={options}
    onChoose={(index) => {
      const target = items[index];
      if (target) {
        snapshot.command({ run: (editor: Editor, range: Range) => insertChip(editor, range, target) });
        return;
      }
      if (!offerCreate) return;
      const { editor, range } = snapshot;
      hub.close("link");
      void create.mutateAsync({ workspaceId, parentId: pageId, title: query })
        .then((page) => {
          // Others may have edited meanwhile: replace the "[[text" only if it is still there.
          const size = editor.state.doc.content.size;
          const still = range.to <= size && editor.state.doc.textBetween(range.from, range.to, "").startsWith("[[");
          const at = still ? range : { from: editor.state.selection.from, to: editor.state.selection.from };
          insertChip(editor, at, { kind: "page", id: page.id });
        })
        .catch((error: unknown) => onError(error instanceof Error && error.message ? `The page could not be created. ${error.message}` : "The page could not be created."));
    }}
    footer={<span>Pages, decisions and discussions you can open</span>}
  />;
}
