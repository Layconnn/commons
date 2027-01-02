"use client";

import { Modal } from "@/components/common/Modal";

import { TemplateBrowser } from "./TemplateBrowser";

// The template gallery (knowledge FRD, F6, FR-23, FR-24): built-in and
// workspace templates with a preview, creating a page from the chosen one
// (under parentId, or under Private), or filling the empty page pageId (its
// chips, FR-26). "New page → From template…" and "More templates…" open it.
export type TemplateGalleryProps = { workspaceId: string; open: boolean; onClose: () => void; parentId?: string | null; private?: boolean; pageId?: string; initialKey?: string };

export function TemplateGallery({ workspaceId, open, onClose, parentId, private: isPrivate, pageId, initialKey }: TemplateGalleryProps) {
  if (!open) return null;
  return <Modal title={pageId ? "Start from a template" : "New page from a template"} description="Built-in templates first, then the ones your workspace saved." onClose={onClose} size="wide" initialFocus="table button">
    <TemplateBrowser workspaceId={workspaceId} parentId={parentId} private={isPrivate} pageId={pageId} headingLevel={3} initialKey={initialKey} onDone={onClose} />
  </Modal>;
}
