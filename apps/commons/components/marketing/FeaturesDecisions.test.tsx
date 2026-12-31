import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import Decisions from "@/app/(marketing)/decisions/page";
import Features from "@/app/(marketing)/features/page";

const LANDING_PATHS = new Set(["/", "/login", "/register", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy"]);

function routeLinks(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')].map((link) => link.getAttribute("href") ?? "");
}

describe("Features", () => {
  afterEach(cleanup);

  it("lists the four pillars, the depth, real-time, knowledge and work bands with an in-page link to each", () => {
    const { container } = render(<Features />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const jump = screen.getByRole("navigation", { name: "On this page" });
    const anchors = within(jump).getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(anchors).toEqual(["#home", "#decisions", "#depth", "#conversations", "#realtime", "#knowledge", "#work", "#security"]);
    for (const anchor of anchors) expect(container.querySelector(anchor ?? "")).toBeTruthy();
  });

  it("shows four live features per pillar beside a real screen, and three next items", () => {
    const { container } = render(<Features />);
    for (const id of ["home", "decisions", "conversations", "security"]) {
      const section = container.querySelector<HTMLElement>(`#${id}`);
      expect(within(section!).getAllByRole("heading", { level: 3 })).toHaveLength(4);
      expect(section!.querySelectorAll("img")).toHaveLength(2);
    }
    expect(screen.getAllByText("Next · Horizon 6")).toHaveLength(3);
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
    ]);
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

  it("describes every Horizon 5 feature in its own band, between Knowledge and Security", () => {
    const { container } = render(<Features />);
    const band = container.querySelector<HTMLElement>("#work")!;
    expect(within(band).getByRole("heading", { level: 2, name: "Turn decisions into work that ships." })).toBeTruthy();
    expect(within(band).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Tasks", "Tasks from decisions", "Delivery", "Projects and boards", "Cycles",
      "GitHub links", "\"Why is this here?\"", "Automations", "ADR export",
    ]);
    const order = [...container.querySelectorAll("section[id]")].map((section) => section.id);
    expect(order.indexOf("work")).toBe(order.indexOf("knowledge") + 1);
    expect(order.indexOf("security")).toBe(order.indexOf("work") + 1);
    // Horizon 5 is no longer listed as coming next; Horizon 6 is.
    expect(screen.queryByText("Next · Horizon 5")).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Intelligence, up next." })).toBeTruthy();
    expect(screen.getAllByText("Next · Horizon 6")).toHaveLength(3);
  });
});

describe("Decisions", () => {
  afterEach(cleanup);

  it("walks a worked record and the lifecycle in order", () => {
    const { container } = render(<Decisions />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const record = container.querySelector("dl");
    expect(within(record!).getAllByRole("term").map((term) => term.textContent)).toEqual(["Question", "Outcome", "Rationale", "Alternatives", "Follow-up", "Came from"]);
    const lifecycle = screen.getByRole("heading", { name: "From proposal to replacement." }).parentElement!.querySelector("ol")!;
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
