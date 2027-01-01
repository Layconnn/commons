import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import Changelog from "@/app/(marketing)/changelog/page";
import Roadmap from "@/app/(marketing)/roadmap/page";
import Security from "@/app/(marketing)/security/page";
import { RELEASES } from "./changelog";

const LANDING_PATHS = new Set(["/", "/login", "/register", "/features", "/decisions", "/security", "/changelog", "/roadmap", "/about", "/terms", "/privacy"]);

function internalLinks(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')].map((link) => link.getAttribute("href") ?? "");
}

describe("Security", () => {
  afterEach(cleanup);

  it("covers signing in, the account, files and data, with no dead links", () => {
    const { container } = render(<Security />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    for (const id of ["sign-in", "account", "files", "ai", "enterprise", "data"]) expect(container.querySelector(`#${id}`)).toBeTruthy();
    // Google and GitHub sign-in (Google and GitHub sign-in FRD, FR-26).
    for (const title of ["Passwords hashed with argon2id", "Two-step sign-in", "Google and GitHub, identity only", "No linking by email alone", "Short-lived downloads", "Download everything"]) {
      expect(screen.getByRole("heading", { level: 3, name: title })).toBeTruthy();
    }
    // Public Premises (FR-9, FR-17): in pairs, like the rest of the group.
    const files = container.querySelector<HTMLElement>("#files")!;
    expect(within(files).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Private storage", "Short-lived downloads", "Safe Markdown", "Careful changes", "Facts checked in your browser", "Public facts have an author",
    ]);
    expect(files.textContent).not.toMatch(/daily|watch|reopen/i);
    // Intelligence (H6 FR-51): how AI reads only what the person can, and what the export carries.
    const ai = container.querySelector<HTMLElement>("#ai")!;
    expect(within(ai).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Off until a manager turns it on", "Only what you can read", "Cited and checked", "Written text is data", "No content in logs", "Limits and an off switch",
    ]);
    expect(screen.getByText(/AI ratings and usage counts/)).toBeTruthy();
    // Enterprise (H7 FR-80): sign-in, provisioning, the log, retention and signatures.
    const enterprise = container.querySelector<HTMLElement>("#enterprise")!;
    expect(within(enterprise).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Single sign-on", "SCIM", "Audit log", "Retention", "Signed webhooks", "Scoped API tokens",
    ]);
    expect(within(enterprise).getByText(/HMAC-SHA256/)).toBeTruthy();
    expect(internalLinks(container).filter((href) => !LANDING_PATHS.has(href))).toEqual([]);
    // Private vulnerability reporting is enabled on the repository.
    expect(screen.getByRole("link", { name: /Report a vulnerability/ }).getAttribute("href")).toBe("https://github.com/Layconnn/commons/security/advisories/new");
  });
});

describe("Changelog", () => {
  afterEach(cleanup);

  it("lists every release newest first, each linking to its pull request", () => {
    render(<Changelog />);
    const releases = within(screen.getByRole("list", { name: "Releases" })).getAllByRole("article");
    expect(releases).toHaveLength(RELEASES.length);
    const dates = RELEASES.map((release) => release.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(new Set(RELEASES.map((release) => release.pr)).size).toBe(RELEASES.length);
    const first = releases[0]!;
    expect(within(first).getByRole("heading", { level: 2 }).textContent).toBe(RELEASES[0]!.title);
    expect(within(first).getByRole("link").getAttribute("href")).toBe(`https://github.com/Layconnn/commons/pull/${RELEASES[0]!.pr}`);
    expect(first.closest("li")?.querySelector("time")?.getAttribute("dateTime")).toBe(RELEASES[0]!.date);
  });
});

describe("Roadmap", () => {
  afterEach(cleanup);

  it("shows seven horizons in order, all shipped (H7 FR-80)", () => {
    const { container } = render(<Roadmap />);
    const horizons = within(screen.getByRole("list", { name: "Horizons" })).getAllByRole("article");
    expect(horizons.map((horizon) => within(horizon).getByRole("heading", { level: 2 }).textContent)).toEqual([
      "Foundations and daily use", "Signature depth", "Real time", "Knowledge", "Work", "Intelligence", "Enterprise",
    ]);
    for (const shipped of horizons) {
      expect(within(shipped).getByText("Shipped")).toBeTruthy();
      expect(within(shipped).getAllByText("(live)").length).toBeGreaterThanOrEqual(6);
      expect(within(shipped).queryByRole("heading", { level: 3, name: "In progress" })).toBeNull();
    }
    expect(within(horizons[2]!).getByText("Channels")).toBeTruthy();
    expect(within(horizons[3]!).getByText("Meeting notes to decisions")).toBeTruthy();
    expect(within(horizons[4]!).getByText("ADR export")).toBeTruthy();
    expect(within(horizons[5]!).getByText("Catch me up")).toBeTruthy();
    expect(within(horizons[5]!).getByText("Cited sources throughout")).toBeTruthy();
    expect(within(horizons[6]!).getByText("SSO and SCIM")).toBeTruthy();
    for (const waiting of ["Now", "Next", "Later", "Planned"]) expect(screen.queryByText(waiting)).toBeNull();
    expect(internalLinks(container).filter((href) => !LANDING_PATHS.has(href))).toEqual([]);
  });
});
