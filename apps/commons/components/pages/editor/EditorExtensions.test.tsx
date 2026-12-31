import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { editorExtensions } from "@/lib/pages/editor/extensions";
import { SuggestionHub } from "@/lib/pages/editor/suggestions";
import { stateFromJson } from "@/lib/pages/schema";
import { PageEditorContext } from "./context";

// The editor's extensions mounted for real (knowledge TDD, Client): the
// schema with node views and Collaboration on a Yjs document renders every
// block, local typing reaches the document, remote changes reach the view,
// and "/", "@" and "[[" open their pickers.

vi.mock("@/lib/trpc/api-client", () => {
  const query = (data: unknown) => ({ data, error: null, isLoading: false, isFetching: false, refetch: vi.fn() });
  return {
    trpc: {
      page: { get: { useQuery: () => query({ title: "Roadmap", icon: "🗺️", archivedAt: null }) } },
      discussion: { getById: { useQuery: () => query({ title: "Launch timing" }) } },
      attachment: { forPage: { useQuery: () => query([{ id: "att1", fileName: "brief.pdf", contentType: "application/pdf", size: 2048 }]) } },
    },
  };
});

afterEach(cleanup);

// jsdom has no layout: ProseMirror measures ranges when it scrolls the selection into view.
beforeAll(() => {
  const empty = () => new DOMRect(0, 0, 0, 0);
  const none = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= empty;
  Range.prototype.getClientRects ??= none;
  Element.prototype.getClientRects ??= none;
  for (const proto of [Text.prototype, Node.prototype] as unknown as { getClientRects?: () => DOMRectList }[]) proto.getClientRects ??= none;
});

const content = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1, blockId: "b1" }, content: [{ type: "text", text: "Plan" }] },
    { type: "paragraph", attrs: { blockId: "b2" }, content: [
      { type: "text", text: "See " },
      { type: "pageLink", attrs: { pageId: "cpage00000000000000000001" } },
      { type: "text", text: " and " },
      { type: "discussionChip", attrs: { discussionId: "cdisc00000000000000000001" } },
      { type: "text", text: " by " },
      { type: "dateChip", attrs: { date: "2027-01-15" } },
    ] },
    { type: "callout", attrs: { blockId: "b3", emoji: "⚠️" }, content: [{ type: "paragraph", attrs: { blockId: "b4" }, content: [{ type: "text", text: "Careful" }] }] },
    { type: "codeBlock", attrs: { blockId: "b5", language: "sql" }, content: [{ type: "text", text: "select 1;" }] },
    { type: "fileBlock", attrs: { blockId: "b6", attachmentId: "att1" } },
    { type: "image", attrs: { blockId: "b7", attachmentId: "att2", src: "/api/files/att2", alt: "A chart", decorative: false, caption: "Week 12" } },
  ],
};

function Harness({ doc, hub, onEditor }: { doc: Y.Doc; hub: SuggestionHub; onEditor: (editor: Editor) => void }) {
  const editor = useEditor({
    extensions: editorExtensions({ workspaceId: "w1", pageId: "p1", editable: true, doc, suggestions: hub }),
    immediatelyRender: true,
    editorProps: { attributes: { role: "textbox", "aria-label": "Page content" } },
    onCreate: ({ editor: created }) => onEditor(created as Editor),
  }, []);
  return <PageEditorContext.Provider value={{ workspaceId: "w1", pageId: "p1", isPrivate: false, editable: true, promptAltFor: null, clearAltPrompt: () => undefined, announce: () => undefined }}>
    <EditorContent editor={editor} />
  </PageEditorContext.Provider>;
}

async function mount() {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, stateFromJson(content));
  const hub = new SuggestionHub();
  let editor: Editor | null = null;
  render(<Harness doc={doc} hub={hub} onEditor={(created) => { editor = created; }} />);
  await waitFor(() => expect(editor).not.toBeNull());
  return { doc, hub, editor: editor! };
}

describe("editorExtensions", () => {
  it("renders every block through the schema and its node views", async () => {
    await mount();
    const box = screen.getByRole("textbox", { name: "Page content" });
    await waitFor(() => expect(box.textContent).toContain("Roadmap"));
    expect(box.querySelector("h1")?.textContent).toBe("Plan");
    expect(box.querySelector('[data-block-id="b1"]')).not.toBeNull();
    expect(screen.getByRole("link", { name: /Roadmap/ }).getAttribute("href")).toBe("/workspace/w1/pages/cpage00000000000000000001");
    expect(screen.getByRole("link", { name: /Launch timing/ }).getAttribute("href")).toBe("/workspace/w1/discussions/cdisc00000000000000000001");
    expect(box.querySelector("time")?.getAttribute("dateTime")).toBe("2027-01-15");
    expect(screen.getByRole("button", { name: /Callout icon ⚠️/ })).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Code language" }) as HTMLSelectElement).value).toBe("sql");
    expect(screen.getByRole("link", { name: "Download brief.pdf" }).getAttribute("href")).toBe("/api/files/att1?download=1");
    expect(screen.getByRole("img", { name: "A chart" }).getAttribute("src")).toBe("/api/files/att2");
    expect(screen.getByText("Week 12")).toBeTruthy();
  });

  it("writes local edits to the document and shows remote ones", async () => {
    const { doc, editor } = await mount();
    const updates: unknown[] = [];
    doc.on("update", (_update: Uint8Array, origin: unknown) => updates.push(origin));
    act(() => { editor.chain().focus("end").insertContent({ type: "paragraph", content: [{ type: "text", text: "Local line" }] }).run(); });
    expect(updates.length).toBeGreaterThan(0);

    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const fragment = other.getXmlFragment("default");
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.setAttribute("blockId", "bremote00001");
    paragraph.insert(0, [new Y.XmlText("From Sam")]);
    other.transact(() => fragment.insert(fragment.length, [paragraph]));
    act(() => { Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)), "remote"); });
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Page content" }).textContent).toContain("From Sam"));
    expect(editor.getText()).toContain("Local line");
  });

  it("opens the block, member and link pickers on their triggers", async () => {
    const { hub, editor } = await mount();
    const kinds: (string | null)[] = [];
    hub.subscribe(() => kinds.push(hub.get()?.kind ?? null));
    act(() => { editor.chain().focus("end").insertContent({ type: "paragraph" }).run(); });
    act(() => { editor.commands.insertContent("/"); });
    await waitFor(() => expect(hub.get()?.kind).toBe("slash"));
    act(() => { editor.commands.insertContent("he"); });
    await waitFor(() => expect(hub.get()?.query).toBe("he"));
    act(() => { editor.commands.insertContent(" "); });
    act(() => { editor.chain().focus("end").insertContent({ type: "paragraph" }).run(); });
    act(() => { editor.commands.insertContent("@"); });
    await waitFor(() => expect(hub.get()?.kind).toBe("mention"));
    act(() => { editor.chain().focus("end").insertContent({ type: "paragraph" }).run(); });
    act(() => { editor.commands.insertContent("[[road"); });
    await waitFor(() => expect(hub.get()?.kind).toBe("link"));
    expect(hub.get()?.query).toBe("road");
    expect(kinds).toContain("slash");
  });
});
