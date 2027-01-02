"use client";

import { useImportSource } from "@/hooks/useImports";
import { importedFromText } from "@/lib/imports/labels";

// "Imported from Notion by Ada on 3 Jan" on a page or a task that an import
// created (H7 FRD, FR-54); nothing on the others.
export function ImportedFrom({ workspaceId, target }: { workspaceId: string; target: { pageId: string } | { taskId: string } }) {
  const source = useImportSource(workspaceId, target).data;
  if (!source) return null;
  return <span>{importedFromText(source.kind, source.by, source.at)}</span>;
}
