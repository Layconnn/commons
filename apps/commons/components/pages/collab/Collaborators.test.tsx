import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";

import { pageAwareness, resetPageAwarenessForTests } from "@/lib/pages/sync/awareness";

const P = "cp00000000000000000000001";
const mocks = vi.hoisted(() => ({ page: { data: { viewer: { canEdit: true }, archivedAt: null } as { viewer: { canEdit: boolean }; archivedAt: Date | null } | undefined } }));
vi.mock("@/hooks/usePage", () => ({ usePage: () => mocks.page }));

import { Collaborators } from "./Collaborators";
import { presenceAnnouncement, presenceChanges } from "./presence";

// Who is here (knowledge FRD, FR-53, FR-57).

function remote(id: string, name: string, mode: "edit" | "view") {
  const awareness = new Awareness(new Y.Doc());
  awareness.setLocalState({ user: { id, name, color: "#000000" }, mode });
  return { awareness, update: () => encodeAwarenessUpdate(awareness, [awareness.clientID]) };
}

function connectPage() {
  const presence = pageAwareness(P);
  const doc = new Y.Doc();
  presence.bind(doc);
  const disconnect = presence.connect({ user: { id: "cu_me", name: "Me", color: "#000000" }, mode: "edit", send: () => undefined });
  return { presence, doc, disconnect };
}

const renderIt = () => render(<ChakraProvider value={defaultSystem}><Collaborators pageId={P} /></ChakraProvider>);

beforeEach(() => {
  resetPageAwarenessForTests();
  mocks.page.data = { viewer: { canEdit: true }, archivedAt: null };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Collaborators", () => {
  it("shows nothing until someone else is here", () => {
    connectPage();
    renderIt();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lists the people here with editing or viewing in words", async () => {
    const { presence } = connectPage();
    renderIt();
    act(() => {
      presence.receive(remote("cu_ada", "Ada Lovelace", "edit").update(), "cu_ada");
      presence.receive(remote("cu_sam", "Sam Okoro", "view").update(), "cu_sam");
    });
    const trigger = screen.getByRole("button", { name: "Ada Lovelace and Sam Okoro are here. Show who is here" });
    expect(trigger.textContent).toContain("Ada Lovelace and Sam Okoro are here");
    fireEvent.click(trigger);
    const list = await screen.findByRole("list", { name: "People on this page", hidden: true });
    const rows = Array.from(list.querySelectorAll("li")).map((row) => row.textContent);
    expect(rows).toEqual(["ALAda Lovelaceediting", "SOSam Okoroviewing"]);
  });

  it("announces joining and leaving politely, at most once per 10 seconds", async () => {
    vi.useFakeTimers();
    const { presence } = connectPage();
    renderIt();
    const status = screen.getByRole("status");
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    const ada = remote("cu_ada", "Ada", "edit");
    act(() => { presence.receive(ada.update(), "cu_ada"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(status.textContent).toBe("Ada joined the page.");
    const sam = remote("cu_sam", "Sam", "edit");
    act(() => { presence.receive(sam.update(), "cu_sam"); });
    ada.awareness.setLocalState(null);
    act(() => { presence.receive(ada.update(), "cu_ada"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(status.textContent).toBe("Ada joined the page.");
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(status.textContent).toBe("Sam joined the page. Ada left the page.");
  });

  it("tells the others this member is viewing when edit access goes (FR-57)", () => {
    const { presence } = connectPage();
    const { rerender } = renderIt();
    expect(presence.awareness?.getLocalState()).toMatchObject({ mode: "edit" });
    mocks.page.data = { viewer: { canEdit: false }, archivedAt: null };
    rerender(<ChakraProvider value={defaultSystem}><Collaborators pageId={P} /></ChakraProvider>);
    expect(presence.awareness?.getLocalState()).toMatchObject({ mode: "view" });
  });
});

describe("presence announcements", () => {
  it("names who joined and left", () => {
    expect(presenceAnnouncement(["Ada"], [])).toBe("Ada joined the page.");
    expect(presenceAnnouncement(["Ada", "Sam", "Ola"], ["Bo"])).toBe("Ada, Sam and Ola joined the page. Bo left the page.");
    expect(presenceAnnouncement([], [])).toBe("");
    const ada = { userId: "a", name: "Ada", color: "#000", mode: "edit" as const };
    const sam = { userId: "s", name: "Sam", color: "#000", mode: "view" as const };
    expect(presenceChanges([ada], [sam])).toEqual({ joined: [sam], left: [ada] });
  });
});
