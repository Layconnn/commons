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
  ["Privacy", Privacy, ["collect", "where", "ai", "browser", "keep", "control", "contact"]],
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
    // Intelligence (H6 FR-50, FR-51): what is sent to Google and under which terms, what is kept, what erasure does.
    expect(screen.getByText("Google’s Gemini API", { selector: "strong" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: /How AI uses your data$/ })).toBeTruthy();
    expect(screen.getByText(/On Commons’ current terms, never private channels, direct messages or private pages/)).toBeTruthy();
    expect(screen.getByText(/Google may use what is sent to improve its products, and people at Google may read it/)).toBeTruthy();
    expect(screen.getByText(/Questions, prompts and answers never go to our logs or error reports/)).toBeTruthy();
    expect(screen.getByText(/leaving a workspace deletes your saved answers there/)).toBeTruthy();
    expect(screen.getByText(/Your saved AI answers and visit times are deleted/)).toBeTruthy();
    expect(screen.getByText(/your AI choices, ratings and monthly usage counts/)).toBeTruthy();
    // Enterprise (H7 FR-79, FR-80): what admins see, what webhooks carry, retention, and what erasure does.
    expect(screen.getByText(/An audit log that the workspace’s admins can read/)).toBeTruthy();
    expect(screen.getByText(/never message text, emails or anything private/)).toBeTruthy();
    expect(screen.getByText(/unless the workspace’s owner sets a period/)).toBeTruthy();
    expect(screen.getByText(/Your API tokens, company sign-in links, team places, permissions and guest access are deleted/)).toBeTruthy();
    expect(screen.getByText(/API tokens \(never the secret\), company sign-in links, imports and admin actions/)).toBeTruthy();
    // Public Premises: answers are kept, exported, and lose the name at erasure.
    expect(screen.getByText(/your answer about it and your note/)).toBeTruthy();
    expect(screen.getByText(/imports and admin actions, and your answers about public facts/)).toBeTruthy();
    expect(screen.getByText(/Your answers about public facts stay on their decisions, credited to/)).toBeTruthy();
  });
});
