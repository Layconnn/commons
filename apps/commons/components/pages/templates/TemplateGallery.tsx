"use client";

// The template gallery (knowledge FRD, FR-23, FR-24): built-in and workspace
// templates with a preview, creating a page from the chosen one.
//
// Cross-row stub (row 1): row 4 replaces the body. Until then it renders nothing.
export type TemplateGalleryProps = { workspaceId: string; open: boolean; onClose: () => void; parentId?: string | null; private?: boolean; pageId?: string };

export function TemplateGallery({ workspaceId, open, onClose, parentId, private: isPrivate, pageId }: TemplateGalleryProps) {
  void workspaceId;
  void open;
  void onClose;
  void parentId;
  void isPrivate;
  void pageId;
  return null;
}
