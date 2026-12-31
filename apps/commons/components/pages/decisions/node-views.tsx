"use client";

import { Extension, type AnyExtension, type Editor, type Node as TiptapNode } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView, NodeViewConstructor } from "@tiptap/pm/view";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import type { ComponentType } from "react";

import type { EditorExtensionOptions } from "@/lib/pages/editor/extensions";
import { DecisionChipView } from "./DecisionChipView";
import { DecisionEmbedView } from "./DecisionEmbedView";

// The editor's node views for decisions (knowledge TDD, Client; FRD FR-28,
// FR-29): the decisionEmbed block renders DecisionEmbedView and the inline
// decisionChip renders DecisionChipView, both live. The nodes themselves stay
// in the shared schema (lib/pages/schema, which the server validates
// against); this extension only adds views, through a ProseMirror plugin, so
// the schema is not declared twice.

export const decisionNodeViewsKey = new PluginKey("decisionNodeViews");

function viewFor(editor: Editor, name: string, component: ComponentType<ReactNodeViewProps>): NodeViewConstructor {
  const render = ReactNodeViewRenderer(component, { as: name === "decisionChip" ? "span" : "div" });
  return (node, view: EditorView, getPos, decorations, innerDecorations) => {
    const extension = editor.extensionManager.extensions.find((item) => item.name === name) as TiptapNode;
    return render({ editor, extension, node, view, getPos, decorations, innerDecorations, HTMLAttributes: {} }) as ReturnType<NodeViewConstructor>;
  };
}

export function decisionNodeViews(options: EditorExtensionOptions): AnyExtension {
  const { workspaceId, pageId } = options;

  function EmbedNode({ node, selected }: ReactNodeViewProps) {
    return <NodeViewWrapper data-type="decision-embed" data-drag-handle="" contentEditable={false}>
      <DecisionEmbedView workspaceId={workspaceId} pageId={pageId} decisionId={(node.attrs.decisionId as string | null) ?? null} selected={selected} />
    </NodeViewWrapper>;
  }

  function ChipNode({ node }: ReactNodeViewProps) {
    return <NodeViewWrapper as="span" data-type="decision-chip" contentEditable={false}>
      <DecisionChipView workspaceId={workspaceId} pageId={pageId} decisionId={(node.attrs.decisionId as string | null) ?? null} />
    </NodeViewWrapper>;
  }

  return Extension.create({
    name: "decisionNodeViews",
    addProseMirrorPlugins() {
      const editor = this.editor;
      return [new Plugin({
        key: decisionNodeViewsKey,
        props: {
          nodeViews: {
            decisionEmbed: viewFor(editor, "decisionEmbed", EmbedNode),
            decisionChip: viewFor(editor, "decisionChip", ChipNode),
          },
        },
      })];
    },
  });
}
