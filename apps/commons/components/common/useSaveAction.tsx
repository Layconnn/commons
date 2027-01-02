"use client";

import { Bookmark, BookmarkX } from "lucide-react";
import { useState } from "react";

import type { RowAction } from "@/components/ui/RowMenu";
import { isSaved, useSavedIds, useSetSaved, type SavedTarget } from "@/hooks/useSaved";

import { ActionModal } from "./ActionModal";

type Asking = { target: SavedTarget; name: string; saved: boolean };

// "Save for later" and "Remove from Saved" for the items of one workspace's
// list: the action for a row's menu, and the one dialog they share.
export function useSaveAction(workspaceId: string) {
  const ids = useSavedIds(workspaceId);
  const [asking, setAsking] = useState<Asking | null>(null);

  const saveAction = (target: SavedTarget, name: string): RowAction[] => {
    if (!ids.data) return [];
    const saved = isSaved(ids.data, target);
    return [{ key: "save", label: saved ? "Remove from Saved" : "Save for later", icon: saved ? BookmarkX : Bookmark, onSelect: () => setAsking({ target, name, saved }) }];
  };
  const saveDialog = asking ? <SaveDialog workspaceId={workspaceId} {...asking} onClose={() => setAsking(null)} /> : null;
  return { saveAction, saveDialog };
}

export function SaveDialog({ workspaceId, target, name, saved, onClose, onDone }: Asking & { workspaceId: string; onClose: () => void; onDone?: () => void }) {
  const set = useSetSaved(workspaceId);
  return <ActionModal
    title={saved ? "Remove from Saved?" : "Save for later?"}
    description={saved ? `“${name}” leaves your Saved list. Nothing else changes.` : `“${name}” goes on your Saved list, which only you can see.`}
    confirmLabel={saved ? "Remove" : "Save"} busyLabel={saved ? "Removing…" : "Saving…"}
    busy={set.isPending} error={set.error ? "Could not change your Saved list. Please try again." : null} onClose={onClose}
    onConfirm={() => set.mutate({ workspaceId, ...target, saved: !saved }, { onSuccess: () => { onClose(); onDone?.(); } })}
  />;
}
