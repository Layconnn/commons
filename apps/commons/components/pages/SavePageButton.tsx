"use client";

import { Bookmark, BookmarkCheck } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { isSaved, useSavedIds, useSetSaved } from "@/hooks/useSaved";

// Save and unsave a page (knowledge FRD, FR-11): it joins the member's
// existing Saved list. Live: saved.changed follows to their other tabs.
export function SavePageButton({ workspaceId, pageId }: { workspaceId: string; pageId: string }) {
  const ids = useSavedIds(workspaceId);
  const set = useSetSaved(workspaceId);
  const saved = isSaved(ids.data, { pageId });
  return <Button variant="ghost" size="sm" aria-pressed={saved} disabled={set.isPending || !ids.data}
    onClick={() => set.mutate({ workspaceId, pageId, saved: !saved })}>
    {saved ? <BookmarkCheck size={15} aria-hidden="true" /> : <Bookmark size={15} aria-hidden="true" />}
    {saved ? "Saved" : "Save"}
  </Button>;
}
