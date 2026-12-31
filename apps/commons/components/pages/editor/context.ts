"use client";

import { createContext, useContext } from "react";

// What the editor's node views and menus share (knowledge TDD, Client): the
// page they belong to, whether the viewer edits, and the image whose alt
// text to ask for right after it was uploaded (FR-19). Node views render
// inside EditorContent, so they read it like any React context.
export type PageEditorContextValue = {
  workspaceId: string;
  pageId: string;
  isPrivate: boolean;
  editable: boolean;
  promptAltFor: string | null;
  clearAltPrompt: () => void;
  announce: (message: string) => void;
};

export const PageEditorContext = createContext<PageEditorContextValue>({
  workspaceId: "",
  pageId: "",
  isPrivate: false,
  editable: false,
  promptAltFor: null,
  clearAltPrompt: () => undefined,
  announce: () => undefined,
});

export const usePageEditor = () => useContext(PageEditorContext);
