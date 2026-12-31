import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

import { VersionView } from "./VersionView";

// A version drawn read-only from its JSON (knowledge FRD, FR-41; TDD,
// Security: rendering through the schema, never as HTML).

const ws = "cws0000000000000000000001";
const text = (value: string, marks?: unknown[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });

describe("VersionView", () => {
  afterEach(() => cleanup());

  it("draws headings from h3, lists, to-dos, marks and chips", () => {
    render(<VersionView workspaceId={ws} title="Plan" content={{
      type: "doc",
      content: [
        { type: "heading", attrs: { blockId: "h", level: 1 }, content: [text("Goals")] },
        { type: "paragraph", attrs: { blockId: "p" }, content: [text("Ship "), text("now", [{ type: "bold" }]), text(" with "), { type: "mention", attrs: { id: "u1", label: "Ada" } }, text(" "), { type: "pageLink", attrs: { pageId: "cpg1" } }] },
        { type: "taskList", attrs: { blockId: "tl" }, content: [{ type: "taskItem", attrs: { blockId: "t", checked: true }, content: [{ type: "paragraph", attrs: { blockId: "tp" }, content: [text("Book the venue")] }] }] },
        { type: "decisionEmbed", attrs: { blockId: "e", decisionId: "cdec1" } },
      ],
    }} />);
    const region = screen.getByRole("region", { name: "Content of this version of Plan" });
    expect(within(region).getByRole("heading", { level: 3, name: "Goals" })).toBeTruthy();
    expect(region.querySelector("strong")?.textContent).toBe("now");
    expect(within(region).getByText("@Ada")).toBeTruthy();
    expect(within(region).getByRole("link", { name: "Linked page" }).getAttribute("href")).toBe(`/workspace/${ws}/pages/cpg1`);
    expect(within(region).getByText("Done:")).toBeTruthy();
    expect(within(region).getByRole("link", { name: "Embedded decision" }).getAttribute("href")).toBe(`/workspace/${ws}/decisions/cdec1`);
  });

  it("drops links the schema does not allow and never renders HTML from text", () => {
    render(<VersionView workspaceId={ws} title="Plan" content={{
      type: "doc",
      content: [{ type: "paragraph", attrs: { blockId: "p" }, content: [text("<img src=x onerror=alert(1)>"), text("bad", [{ type: "link", attrs: { href: "javascript:alert(1)" } }]), text("good", [{ type: "link", attrs: { href: "https://example.com" } }])] }],
    }} />);
    const region = screen.getByRole("region");
    expect(region.querySelector("img")).toBeNull();
    expect(within(region).getByText(/<img src=x/)).toBeTruthy();
    expect(within(region).queryByRole("link", { name: "bad" })).toBeNull();
    expect(within(region).getByRole("link", { name: "good" }).getAttribute("href")).toBe("https://example.com");
  });

  it("says when a version is empty", () => {
    render(<VersionView workspaceId={ws} title="Plan" content={{ type: "doc", content: [{ type: "paragraph", attrs: { blockId: "p" } }] }} />);
    expect(screen.getByText("This version is empty.")).toBeTruthy();
  });
});
