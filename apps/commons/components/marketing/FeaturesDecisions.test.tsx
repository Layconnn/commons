import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import Decisions from "@/app/(marketing)/decisions/page";
import Features from "@/app/(marketing)/features/page";

const LANDING_PATHS = new Set(["/", "/login", "/register", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy", "/developers", "/security#enterprise"]);

function routeLinks(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')].map((link) => link.getAttribute("href") ?? "");
}

describe("Features", () => {
  afterEach(cleanup);

  it("lists the four pillars, the depth, real-time, knowledge, work, intelligence and enterprise bands with an in-page link to each", () => {
    const { container } = render(<Features />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const jump = screen.getByRole("navigation", { name: "On this page" });
    const anchors = within(jump).getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(anchors).toEqual(["#home", "#decisions", "#depth", "#conversations", "#realtime", "#knowledge", "#work", "#intelligence", "#enterprise", "#security"]);
    for (const anchor of anchors) expect(container.querySelector(anchor ?? "")).toBeTruthy();
  });

  it("shows four live features per pillar beside a real screen, and lists nothing as coming next", () => {
    const { container } = render(<Features />);
    for (const id of ["home", "decisions", "conversations", "security"]) {
      const section = container.querySelector<HTMLElement>(`#${id}`);
      expect(within(section!).getAllByRole("heading", { level: 3 })).toHaveLength(4);
      expect(section!.querySelectorAll("img")).toHaveLength(2);
    }
    expect(screen.queryByText(/^Next · /)).toBeNull();
    expect(routeLinks(container).filter((href) => !LANDING_PATHS.has(href))).toEqual([]);
  });
});

describe("Features: decisions with depth (signature depth FR-45)", () => {
  afterEach(cleanup);

  it("describes every Horizon 2 feature in its own band, between Decisions and Conversations", () => {
    const { container } = render(<Features />);
    const band = container.querySelector<HTMLElement>("#depth")!;
    expect(within(band).getByRole("heading", { level: 2, name: "From the first question to whether it worked." })).toBeTruthy();
    expect(within(band).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Types and templates", "Options matrix", "Promote and ask", "Disagree and commit", "Revisits and assumptions",
      "Outcome reviews", "Links and graph", "Timeline and health", "Saved views",
      "Facts that stopped being true",
    ]);
    // Public Premises, first release: nothing watches a fact or reopens a decision yet.
    expect(within(band).getByText(/names one that is no longer true, you see it beside your text/)).toBeTruthy();
    expect(band.textContent).not.toMatch(/daily|watch|reopen|every day/i);
    const order = [...container.querySelectorAll("section[id]")].map((section) => section.id);
    expect(order.indexOf("depth")).toBe(order.indexOf("decisions") + 1);
    expect(order.indexOf("conversations")).toBe(order.indexOf("depth") + 1);
    // Horizon 2 is no longer listed as coming next.
    expect(screen.queryByText("Next · Horizon 2")).toBeNull();
  });
});

describe("Features: real time (H3 FR-69)", () => {
  afterEach(cleanup);

  it("describes every Horizon 3 feature in its own band, after Conversations", () => {
    const { container } = render(<Features />);
    const band = container.querySelector<HTMLElement>("#realtime")!;
    expect(within(band).getByRole("heading", { level: 2, name: "Quick talk, next to the record." })).toBeTruthy();
    expect(within(band).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Channels", "Direct messages", "Presence and status", "Polls", "Messages become decisions",
      "Send later and reminders", "Slash commands", "Installable app and push", "Private stays private",
    ]);
    const order = [...container.querySelectorAll("section[id]")].map((section) => section.id);
    expect(order.indexOf("realtime")).toBe(order.indexOf("conversations") + 1);
    // Horizon 3 is no longer listed as coming next.
    expect(screen.queryByText("Next · Horizon 3")).toBeNull();
  });
});

describe("Features: knowledge (H4 FR-75)", () => {
  afterEach(cleanup);

  it("describes every Horizon 4 feature in its own band, after Real time", () => {
    const { container } = render(<Features />);
    const band = container.querySelector<HTMLElement>("#knowledge")!;
    expect(within(band).getByRole("heading", { level: 2, name: "Write the specs that produce decisions." })).toBeTruthy();
    expect(within(band).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Pages", "Block editor", "Templates", "Decision embeds", "Comments and history",
      "Databases", "Editing together", "Verified pages", "Meeting notes to decisions",
    ]);
    const order = [...container.querySelectorAll("section[id]")].map((section) => section.id);
    expect(order.indexOf("knowledge")).toBe(order.indexOf("realtime") + 1);
    // Horizon 4 is no longer listed as coming next.
    expect(screen.queryByText("Next · Horizon 4")).toBeNull();
    expect(within(container.querySelector<HTMLElement>("#security")!).getByText(/pages as Markdown, databases as CSV/)).toBeTruthy();
  });
});

describe("Features: work (H5 FR-81)", () => {
  afterEach(cleanup);

  it("describes every Horizon 5 feature in its own band, after Knowledge", () => {
    const { container } = render(<Features />);
    const band = container.querySelector<HTMLElement>("#work")!;
    expect(within(band).getByRole("heading", { level: 2, name: "Turn decisions into work that ships." })).toBeTruthy();
    expect(within(band).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Tasks", "Tasks from decisions", "Delivery", "Projects and boards", "Cycles",
      "GitHub links", "\"Why is this here?\"", "Automations", "ADR export",
    ]);
    const order = [...container.querySelectorAll("section[id]")].map((section) => section.id);
    expect(order.indexOf("work")).toBe(order.indexOf("knowledge") + 1);
    // Horizon 5 is no longer listed as coming next.
    expect(screen.queryByText("Next · Horizon 5")).toBeNull();
  });
});

describe("Features: intelligence (H6 FR-51)", () => {
  afterEach(cleanup);

  it("describes every Horizon 6 feature in its own band, between Work and Enterprise", () => {
    const { container } = render(<Features />);
    const band = container.querySelector<HTMLElement>("#intelligence")!;
    expect(within(band).getByRole("heading", { level: 2, name: "Read the record so you do not have to." })).toBeTruthy();
    expect(within(band).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Catch me up", "Ask the workspace", "Draft a decision", "Duplicate and contradiction checks", "Smart digest",
      "Cited sources", "Off until a manager turns it on", "Your controls", "Works without AI",
      "What is sent, and under which terms",
    ]);
    const order = [...container.querySelectorAll("section[id]")].map((section) => section.id);
    expect(order.indexOf("intelligence")).toBe(order.indexOf("work") + 1);
    expect(order.indexOf("enterprise")).toBe(order.indexOf("intelligence") + 1);
  });

  it("says what is sent, to whom and under the free-tier terms, with the daily limits", () => {
    const { container } = render(<Features />);
    const band = container.querySelector<HTMLElement>("#intelligence")!;
    const terms = [...band.querySelectorAll("dt")].map((term) => term.textContent);
    expect(terms).toEqual(["What is sent", "To whom", "Under which terms"]);
    expect(within(band).getByText(/never private channels, direct messages or private pages/)).toBeTruthy();
    expect(within(band).getByText("Google's Gemini API.")).toBeTruthy();
    expect(within(band).getByText(/Google may use what is sent to improve its products, and people at Google may read it/)).toBeTruthy();
    expect(within(band).getByText(/up to 40 requests a day for each person and 200 for each workspace/)).toBeTruthy();
    expect(within(band).getByRole("link", { name: "How AI uses your data" }).getAttribute("href")).toBe("/privacy");
    expect(within(container.querySelector<HTMLElement>("#security")!).getByText(/with your AI settings and ratings/)).toBeTruthy();
  });
});

describe("Decisions", () => {
  afterEach(cleanup);

  it("walks a worked record and the lifecycle in order", () => {
    const { container } = render(<Decisions />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const record = container.querySelector("dl");
    expect(within(record!).getAllByRole("term").map((term) => term.textContent)).toEqual(["Question", "Outcome", "Rationale", "Alternatives", "Follow-up", "Came from"]);
    const lifecycle = screen.getByRole("heading", { name: "From proposal to replacement." }).closest("section")!.querySelector("ol")!;
    expect(within(lifecycle).getAllByRole("heading", { level: 3 }).map((step) => step.textContent)).toEqual(["Proposal", "Review", "Decided", "Replaced"]);
  });

  it("shows reviews, replacement and history beside real screens", () => {
    const { container } = render(<Decisions />);
    for (const title of ["Agreement you can point to.", "Change your mind in the open.", "Nothing is edited silently."]) {
      expect(screen.getByRole("heading", { level: 2, name: title })).toBeTruthy();
    }
    expect(container.querySelectorAll("img")).toHaveLength(6);
    expect(routeLinks(container).filter((href) => !LANDING_PATHS.has(href))).toEqual([]);
  });
});

describe("Features: enterprise (H7 FR-80)", () => {
  afterEach(cleanup);

  it("describes every Horizon 7 feature in its own band, between Intelligence and Security, with links to the details", () => {
    const { container } = render(<Features />);
    const band = container.querySelector<HTMLElement>("#enterprise")!;
    expect(within(band).getByRole("heading", { level: 2, name: "Ready for a larger team." })).toBeTruthy();
    expect(within(band).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Teams", "Granular permissions", "Guests", "Audit log", "API", "Webhooks", "Imports", "SSO and SCIM", "Export and retention",
    ]);
    const order = [...container.querySelectorAll("section[id]")].map((section) => section.id);
    expect(order.indexOf("enterprise")).toBe(order.indexOf("intelligence") + 1);
    expect(order.indexOf("security")).toBe(order.indexOf("enterprise") + 1);
    expect(routeLinks(band)).toEqual(["/security#enterprise", "/developers"]);
  });
});
