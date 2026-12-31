import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import About from "@/app/(marketing)/about/page";
import Privacy from "@/app/(marketing)/privacy/page";
import Terms from "@/app/(marketing)/terms/page";

const LANDING_PATHS = new Set(["/", "/login", "/register", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy"]);

function internalLinks(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')].map((link) => link.getAttribute("href") ?? "");
}

describe("About", () => {
  afterEach(cleanup);

  it("states the purpose, four values and what Commons is not", () => {
    const { container } = render(<About />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(4);
    expect(screen.getByRole("link", { name: "Read the code on GitHub" }).getAttribute("href")).toBe("https://github.com/Layconnn/commons");
    expect(internalLinks(container).filter((href) => !LANDING_PATHS.has(href))).toEqual([]);
  });
});

describe.each([
  ["Privacy", Privacy, ["collect", "where", "browser", "keep", "control", "contact"]],
  ["Terms", Terms, ["early-access", "account", "content", "use", "privacy", "changes"]],
] as const)("%s", (_name, Page, ids) => {
  afterEach(cleanup);

  it("has a dated title and a contents list that links to every section", () => {
    const { container } = render(<Page />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(container.querySelector("time")?.getAttribute("dateTime")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const contents = within(screen.getByRole("navigation", { name: "Contents" })).getAllByRole("link");
    expect(contents.map((link) => link.getAttribute("href"))).toEqual(ids.map((id) => `#${id}`));
    for (const id of ids) expect(container.querySelector(`#${id} h2`)).toBeTruthy();
    expect(internalLinks(container).filter((href) => !LANDING_PATHS.has(href))).toEqual([]);
  });
});

describe("Privacy", () => {
  afterEach(cleanup);

  it("names every place data is stored and how to export or delete it", () => {
    render(<Privacy />);
    for (const provider of ["Vercel", "Neon", "Upstash", "Cloudflare R2", "Resend", "Ably", "Browser push services", "Sentry"]) expect(screen.getByText(provider)).toBeTruthy();
    // Real time (H3 FR-68): messages and push devices are named, and what erasure does to them.
    expect(screen.getByText(/channel and direct messages, polls and your votes/)).toBeTruthy();
    expect(screen.getByText(/your poll votes still count without naming you/)).toBeTruthy();
    expect(screen.getByText(/download everything about your account as a JSON file/)).toBeTruthy();
    // Knowledge (H4 FR-74): pages are named, page edits through Ably are encrypted, and what erasure does to pages.
    expect(screen.getByText(/pages, page comments and databases/)).toBeTruthy();
    expect(screen.getByText(/encrypted with a key for that page/)).toBeTruthy();
    expect(screen.getByText(/your private pages are deleted, and mentions of you in pages read/)).toBeTruthy();
    expect(screen.getByText(/with your pages in Markdown, your databases as CSV/)).toBeTruthy();
    // Work (H5 FR-80): tasks are named, what GitHub sends and keeps, and what erasure does to work.
    expect(screen.getByText(/tasks, task comments, projects and automation rules, reactions/)).toBeTruthy();
    expect(screen.getByText("GitHub", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText(/never their description or code/)).toBeTruthy();
    expect(screen.getByText(/mentions of you in tasks read/)).toBeTruthy();
    expect(screen.getByText(/change your email address, or close your account/)).toBeTruthy();
  });
});
