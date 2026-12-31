import { mergeAttributes, Node } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import { TaskItem } from "@tiptap/extension-list";

// In-repo nodes of the page schema (knowledge TDD, "Shared modules"; FRD
// FR-13). Server-safe: no React. Node views are added by the editor (row 3)
// on top of these definitions, so the schema the server validates against is
// exactly the one browsers edit.

const dataAttribute = (name: string, attribute: string, fallback: unknown = null) => ({
  default: fallback,
  parseHTML: (element: HTMLElement) => element.getAttribute(attribute) ?? fallback,
  renderHTML: (attributes: Record<string, unknown>) => (attributes[name] == null ? {} : { [attribute]: String(attributes[name]) }),
});

// A callout: an emoji and text.
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "paragraph+",
  defining: true,
  addAttributes() {
    return { emoji: dataAttribute("emoji", "data-emoji", "💡") };
  },
  parseHTML() {
    return [{ tag: "div[data-type=\"callout\"]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "callout" }), 0];
  },
});

// A file card for an attachment of the page's workspace (FR-19).
export const FileBlock = Node.create({
  name: "fileBlock",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { attachmentId: dataAttribute("attachmentId", "data-attachment-id") };
  },
  parseHTML() {
    return [{ tag: "div[data-type=\"file\"]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "file" })];
  },
});

// A live card of a decision (FR-28); the node view renders the record.
export const DecisionEmbed = Node.create({
  name: "decisionEmbed",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { decisionId: dataAttribute("decisionId", "data-decision-id") };
  },
  parseHTML() {
    return [{ tag: "div[data-type=\"decision-embed\"]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "decision-embed" })];
  },
});

// "Decision to record" (FR-23, FR-65): a line meant to become a proposal.
export const DecisionDraft = Node.create({
  name: "decisionDraft",
  group: "block",
  content: "inline*",
  defining: true,
  parseHTML() {
    return [{ tag: "div[data-type=\"decision-draft\"]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "decision-draft" }), 0];
  },
});

function inlineAtom(name: string, attribute: string, idAttribute: string, tag: string) {
  return Node.create({
    name,
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    addAttributes() {
      return { [attribute]: dataAttribute(attribute, idAttribute) };
    },
    parseHTML() {
      return [{ tag: `span[data-type="${tag}"]` }];
    },
    renderHTML({ HTMLAttributes }) {
      return ["span", mergeAttributes(HTMLAttributes, { "data-type": tag })];
    },
  });
}

// Chips (FR-18, FR-29, FR-67): they show the target's current title, so only ids are stored.
export const PageLink = inlineAtom("pageLink", "pageId", "data-page-id", "page-link");
export const DecisionChip = inlineAtom("decisionChip", "decisionId", "data-decision-id", "decision-chip");
export const DiscussionChip = inlineAtom("discussionChip", "discussionId", "data-discussion-id", "discussion-chip");
// An ISO day, "2027-01-15" (an action item's due date, FR-67).
export const DateChip = inlineAtom("dateChip", "date", "data-date", "date-chip");

// Images are attachments of the page's workspace (FR-19): alt text, or marked decorative, and a caption.
export const PageImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      attachmentId: dataAttribute("attachmentId", "data-attachment-id"),
      decorative: {
        default: false,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-decorative") === "true",
        renderHTML: (attributes: Record<string, unknown>) => (attributes.decorative ? { "data-decorative": "true" } : {}),
      },
      caption: dataAttribute("caption", "data-caption"),
    };
  },
}).configure({ inline: false, allowBase64: false });

// A to-do can be a follow-up for a decision (FR-68): stored on the item. A
// converted to-do carries its task's id (H5 FR-26), shown as a key chip.
export const PageTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      decisionId: dataAttribute("decisionId", "data-decision-id"),
      taskId: dataAttribute("taskId", "data-task-id"),
    };
  },
}).configure({ nested: true });
