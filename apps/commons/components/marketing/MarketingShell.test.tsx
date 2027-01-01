import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ pathname: "/features" }));

vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/components/theme/PublicThemeControl", () => ({ PublicThemeControl: () => null }));

import { MarketingShell } from "./MarketingShell";

const PAGES = ["/features", "/decisions", "/security", "/changelog", "/roadmap", "https://github.com/Layconnn/commons"];
const hrefs = (element: HTMLElement) => within(element).getAllByRole("link").map((link) => link.getAttribute("href"));

describe("MarketingShell", () => {
  beforeEach(() => { mocks.pathname = "/features"; });
  afterEach(cleanup);

  it("lists every page, marks the current one and puts the marker under it", () => {
    render(<MarketingShell><p>Body</p></MarketingShell>);
    const site = screen.getByRole("navigation", { name: "Site" });
    expect(hrefs(site)).toEqual(PAGES);
    expect(within(site).getByRole("link", { name: "Product" }).getAttribute("aria-current")).toBe("page");
    expect(within(site).getByRole("link", { name: "Security" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByTestId("nav-pill")).toBeTruthy();
    expect(screen.getByText("Body").closest("main")?.className).toContain("mk-page-enter");
  });

  it("has the logo, sign in and a way to start beside the links", () => {
    render(<MarketingShell><p>Body</p></MarketingShell>);
    const banner = within(screen.getByRole("banner"));
    const home = banner.getByRole("link", { name: "Commons home" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.querySelector('svg[viewBox="0 0 32 22"]')).toBeTruthy();
    expect(banner.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
    expect(banner.getByRole("link", { name: "Start a workspace" }).getAttribute("href")).toBe("/register");
  });

  it("has no marker on Home, and lists every page in the footer", () => {
    mocks.pathname = "/";
    render(<MarketingShell><p>Body</p></MarketingShell>);
    expect(screen.queryByTestId("nav-pill")).toBeNull();
    expect(hrefs(screen.getByRole("navigation", { name: "Footer" }))).toEqual([...PAGES, "/developers", "/about", "/terms", "/privacy", "/login"]);
    expect(screen.getByRole("link", { name: "Skip to content" }).getAttribute("href")).toBe("#main-content");
  });

  it("links to the register only when something is published (Public Premises TDD, Rollout)", () => {
    const { unmount } = render(<MarketingShell><p>Body</p></MarketingShell>);
    expect(document.querySelector('a[href="/premises"]')).toBeNull();
    unmount();
    mocks.pathname = "/premises/P-0031";
    render(<MarketingShell premises><p>Body</p></MarketingShell>);
    const link = within(screen.getByRole("navigation", { name: "Site" })).getByRole("link", { name: "Public Premises" });
    expect(link.getAttribute("href")).toBe("/premises");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(hrefs(screen.getByRole("navigation", { name: "Footer" }))).toContain("/premises");
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(hrefs(screen.getByRole("navigation", { name: "Site menu" }))).toContain("/premises");
  });

  it("opens and closes the phone menu, which has every page too", () => {
    render(<MarketingShell><p>Body</p></MarketingShell>);
    const toggle = screen.getByRole("button", { name: "Open menu" });
    fireEvent.click(toggle);
    const menu = screen.getByRole("navigation", { name: "Site menu" });
    expect(hrefs(menu)).toEqual([...PAGES, "/login", "/register"]);
    expect(within(menu).getByRole("link", { name: "Product" }).getAttribute("aria-current")).toBe("page");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("navigation", { name: "Site menu" })).toBeNull();
  });
});
