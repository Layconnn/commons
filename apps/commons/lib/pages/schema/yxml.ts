import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import { yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { getPageSchema, PAGE_FRAGMENT } from "./extensions";
import type { PageJson } from "./json";

// ProseMirror JSON <-> Yjs XML, the encoding y-prosemirror (and Tiptap's
// Collaboration extension) uses: an XmlElement per node named after its type
// with its non-null attributes, and an XmlText per run of text whose
// attributes are its marks ({ bold: {}, link: { href, ... } }). The server
// builds blocks with jsonToYXml for its own edits (embeds, ticks, restores);
// schema.test.ts checks it against y-tiptap's prosemirrorJSONToYXmlFragment.

type YAttributes = Record<string, Record<string, unknown>>;

function marksToAttributes(marks: readonly Mark[]): YAttributes {
  const attributes: YAttributes = {};
  // No mark in the page schema overlaps itself, so names are not hashed.
  for (const mark of marks) attributes[mark.type.name] = { ...mark.attrs };
  return attributes;
}

function textToYXml(nodes: PMNode[]): Y.XmlText {
  const text = new Y.XmlText();
  text.applyDelta(nodes.map((node) => ({ insert: node.text ?? "", attributes: marksToAttributes(node.marks) })));
  return text;
}

function nodeToYXml(node: PMNode): Y.XmlElement {
  const element = new Y.XmlElement(node.type.name);
  for (const [key, value] of Object.entries(node.attrs)) {
    if (value !== null && value !== undefined) element.setAttribute(key, value as string);
  }
  const children: (Y.XmlElement | Y.XmlText)[] = [];
  let run: PMNode[] = [];
  node.content.forEach((child) => {
    if (child.isText) {
      run.push(child);
      return;
    }
    if (run.length) children.push(textToYXml(run));
    run = [];
    children.push(nodeToYXml(child));
  });
  if (run.length) children.push(textToYXml(run));
  if (children.length) element.insert(0, children);
  return element;
}

// One block (or any node) as a detached XmlElement, ready to insert.
// Attributes are normalized through the schema first (defaults filled).
export function jsonToYXml(json: PageJson): Y.XmlElement {
  return nodeToYXml(getPageSchema().nodeFromJSON(json));
}

// Replaces a fragment's content with a document's blocks.
export function writeJsonToFragment(fragment: Y.XmlFragment, json: PageJson) {
  if (fragment.length) fragment.delete(0, fragment.length);
  const blocks = (json.content ?? []).map(jsonToYXml);
  if (blocks.length) fragment.insert(0, blocks);
}

export function fragmentToJson(fragment: Y.XmlFragment): PageJson {
  return yXmlFragmentToProsemirrorJSON(fragment) as PageJson;
}

export const pageFragment = (doc: Y.Doc) => doc.getXmlFragment(PAGE_FRAGMENT);

export function docToJson(doc: Y.Doc): PageJson {
  return fragmentToJson(pageFragment(doc));
}

// Stored updates applied as one local transaction. Yjs runs a formatting
// cleanup after every remote transaction that touches formatted text: it
// deletes format markers it judges redundant, as a new change of this copy.
// A browser sends that change on like any other edit, but a copy the server
// rebuilds from the log keeps it to itself, and a marker that looked
// redundant on replay can matter once a concurrent update lands, so the
// server's document (and what it compacts into docState, derives into
// contentJson, or keeps as a version) drifted from every browser's: text
// bold on the server and plain in each tab. In one local transaction no
// cleanup runs, and the server's copy is exactly the log (FR-52, NFR-6).
export function applyStoredUpdates(doc: Y.Doc, updates: Iterable<Uint8Array>): void {
  doc.transact(() => {
    for (const update of updates) Y.applyUpdate(doc, update);
  });
}

// A document rebuilt from a stored state and the updates after it.
export function docFromStored(state: Uint8Array | null | undefined, updates: Iterable<Uint8Array> = []): Y.Doc {
  const doc = new Y.Doc();
  applyStoredUpdates(doc, [...(state?.length ? [state] : []), ...updates]);
  return doc;
}

// A Yjs state (update encoding) for a new page with this content (FR-24).
export function stateFromJson(json: PageJson): Uint8Array {
  const doc = new Y.Doc();
  writeJsonToFragment(pageFragment(doc), json);
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return state;
}
