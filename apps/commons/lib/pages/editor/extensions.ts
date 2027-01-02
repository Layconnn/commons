import { Extension, type AnyExtension, type Editor, type Range } from "@tiptap/core";
import { Collaboration } from "@tiptap/extension-collaboration";
import { Mention } from "@tiptap/extension-mention";
import { Placeholder } from "@tiptap/extensions";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { Suggestion } from "@tiptap/suggestion";
import type * as Y from "yjs";

import { decisionNodeViews } from "@/components/pages/decisions/node-views";
import { DateChipView, DiscussionChipView, PageLinkView } from "@/components/pages/editor/ChipViews";
import { CalloutView, CodeBlockView, FileBlockView, ImageView } from "@/components/pages/editor/NodeViews";
import { decisionLineLabels } from "@/components/pages/meeting/DecisionLineLabels";
import { TaskChips } from "@/components/pages/meeting/TaskChips";

import { EMPTY_COPY } from "../labels";
import { Callout, DateChip, DiscussionChip, FileBlock, PAGE_FRAGMENT, PageImage, PageLink, schemaExtensions } from "../schema";
import { blockFlashPlugin } from "./blocks";
import { carets } from "./carets";
import { commentHighlights } from "./comment-highlights";
import { BlockKeymap } from "./keymap";
import { looksLikeMarkdown, markdownToPageJson } from "./markdown";
import type { SuggestionHub } from "./suggestions";

// The editor's extensions (knowledge TDD, Client): the shared schema
// (lib/pages/schema, the same one the server validates against) plus node
// views, keymaps and the plugins other rows add through the slot list below.
//
// Row 3 owns this file after row 1: Collaboration on the provider's
// document, the "/", "@" and "[[" pickers, block keys, Markdown and file
// paste, and node views. Node views extend the schema's own nodes, so the
// schema stays exactly the server's. When two extensions share a name the
// later one wins, so a row's slot line can replace a node view.
export type EditorExtensionOptions = {
  workspaceId: string;
  pageId: string;
  editable: boolean;
  // The page's Yjs document, from DocProvider.
  doc: Y.Doc;
  suggestions: SuggestionHub;
  // Images and files pasted or dropped (FR-19); `at` is the drop position.
  onFiles?: (files: File[], at: number | null) => void;
  announce?: (message: string) => void;
  openBlockMenu?: () => void;
};

const view = ReactNodeViewRenderer;

// Pasted plain text that looks like Markdown becomes blocks (FR-14); pasted
// and dropped files upload (FR-19). HTML paste stays with ProseMirror, which
// parses it through the schema only.
function pastePlugin(options: EditorExtensionOptions, editor: () => Editor) {
  return new Plugin({
    key: new PluginKey("pagePaste"),
    props: {
      // Images from other sites can't be stored (the server refuses them):
      // they are left out of pasted HTML rather than failing the save.
      transformPastedHTML(html) {
        if (!/<img/i.test(html) || typeof window === "undefined") return html;
        const parsed = new window.DOMParser().parseFromString(html, "text/html");
        for (const image of Array.from(parsed.querySelectorAll("img"))) {
          const src = image.getAttribute("src") ?? "";
          if (!src.startsWith("/") || src.startsWith("//")) image.remove();
        }
        return parsed.body.innerHTML;
      },
      handlePaste(viewState, event) {
        const data = event.clipboardData;
        if (!data || !viewState.editable) return false;
        const files = Array.from(data.files ?? []);
        if (files.length && options.onFiles) {
          options.onFiles(files, null);
          return true;
        }
        if (data.getData("text/html")) return false;
        const text = data.getData("text/plain");
        if (!text || viewState.state.selection.$from.parent.type.spec.code || !looksLikeMarkdown(text)) return false;
        const content = markdownToPageJson(text).content ?? [];
        return editor().commands.insertContent(content);
      },
      handleDrop(viewState, event, _slice, moved) {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (moved || !files.length || !options.onFiles || !viewState.editable) return false;
        const at = viewState.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
        event.preventDefault();
        options.onFiles(files, at);
        return true;
      },
    },
  });
}

type PickerItem = { run: (editor: Editor, range: Range) => void };

// "/" at the start of a block or after a space, outside code (FR-15).
function slashCommand(hub: SuggestionHub) {
  return Extension.create({
    name: "pageSlashCommand",
    addProseMirrorPlugins() {
      return [Suggestion<PickerItem, PickerItem>({
        editor: this.editor,
        pluginKey: new PluginKey("pageSlash"),
        char: "/",
        allowedPrefixes: [" "],
        allow: ({ state }) => !state.selection.$from.parent.type.spec.code,
        items: () => [],
        command: ({ editor, range, props }) => props.run(editor, range),
        render: hub.render("slash"),
      })];
    },
  });
}

// "[[" anywhere outside code, titles with spaces (FR-18).
function linkPicker(hub: SuggestionHub) {
  return Extension.create({
    name: "pageLinkPicker",
    addProseMirrorPlugins() {
      return [Suggestion<PickerItem, PickerItem>({
        editor: this.editor,
        pluginKey: new PluginKey("pageLinkPicker"),
        char: "[[",
        allowSpaces: true,
        allowedPrefixes: null,
        allow: ({ state }) => !state.selection.$from.parent.type.spec.code,
        items: () => [],
        command: ({ editor, range, props }) => props.run(editor, range),
        render: hub.render("link"),
      })];
    },
  });
}

export function editorExtensions(options: EditorExtensionOptions): AnyExtension[] {
  let current: Editor | null = null;
  const replaced: Record<string, AnyExtension> = {
    callout: Callout.extend({ addNodeView: () => view(CalloutView) }),
    fileBlock: FileBlock.extend({ addNodeView: () => view(FileBlockView) }),
    image: PageImage.extend({ addNodeView: () => view(ImageView) }),
    pageLink: PageLink.extend({ addNodeView: () => view(PageLinkView, { as: "span" }) }),
    discussionChip: DiscussionChip.extend({ addNodeView: () => view(DiscussionChipView, { as: "span" }) }),
    dateChip: DateChip.extend({ addNodeView: () => view(DateChipView, { as: "span" }) }),
    // "@" for members (FR-17); the chip stores the member's id and name.
    mention: Mention.configure({
      HTMLAttributes: { class: "mention" },
      suggestion: { char: "@", pluginKey: new PluginKey("pageMention"), allowedPrefixes: [" ", "("], items: () => [], render: options.suggestions.render("mention") },
    }),
  };
  const base = schemaExtensions.map((extension) => {
    if (extension.name === "starterKit") {
      // The code block's language label is a node view (FR-13).
      return extension.extend({
        addExtensions() {
          return (this.parent?.() ?? []).map((child: AnyExtension) => (child.name === "codeBlock" ? child.extend({ addNodeView: () => view(CodeBlockView) }) : child));
        },
      });
    }
    return replaced[extension.name] ?? extension;
  });

  const extensions: AnyExtension[] = [
    ...base,
    Collaboration.configure({ document: options.doc, field: PAGE_FRAGMENT }),
    Placeholder.configure({
      showOnlyCurrent: true,
      includeChildren: false,
      placeholder: ({ editor, node }) => {
        if (editor.isEmpty) return EMPTY_COPY.page;
        if (node.type.name === "heading") return `Heading ${node.attrs.level as number}`;
        if (node.type.name === "paragraph") return "Press / for blocks";
        return "";
      },
    }),
    slashCommand(options.suggestions),
    linkPicker(options.suggestions),
    BlockKeymap.configure({ announce: options.announce ?? (() => undefined), openBlockMenu: options.openBlockMenu ?? (() => undefined) }),
    Extension.create({ name: "pageBlockFlash", addProseMirrorPlugins: () => [blockFlashPlugin()] }),
    Extension.create({
      name: "pagePaste",
      onCreate() { current = this.editor; },
      addProseMirrorPlugins() {
        current = this.editor;
        return [pastePlugin(options, () => current!)];
      },
    }),
    // H4 slots (editor extensions): knowledge rows replace their own placeholder with one line.
    decisionNodeViews(options),
    commentHighlights.configure({ pageId: options.pageId }),
    carets.configure({ pageId: options.pageId, doc: options.doc }), // H4 row 9
    decisionLineLabels, TaskChips,
    // /H4 slots
  ];

  // One extension per name, the last one winning (a slot line can replace a node view).
  const byName = new Map<string, AnyExtension>();
  for (const extension of extensions) {
    byName.delete(extension.name);
    byName.set(extension.name, extension);
  }
  return [...byName.values()];
}
