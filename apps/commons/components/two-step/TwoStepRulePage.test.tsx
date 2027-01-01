import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TwoStepRuleView } from "@repo/validators/enterprise";

const mocks = vi.hoisted(() => ({ view: {} as unknown, set: { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as unknown } }));

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { name: "Acme" } }) }));
vi.mock("./useTwoStepRule", async () => ({
  twoStepRuleError: (await vi.importActual<typeof import("./useTwoStepRule")>("./useTwoStepRule")).twoStepRuleError,
  useTwoStepRule: () => ({ data: mocks.view, error: null }),
  useSetTwoStepRule: () => mocks.set,
}));

import { TwoStepRulePage } from "./TwoStepRulePage";

const show = (overrides: Partial<TwoStepRuleView> = {}) => {
  mocks.view = { workspaceId: "w1", required: false, ownTwoStep: true, people: 5, without: 3, ssoEnabled: false, ...overrides };
  return render(<TwoStepRulePage workspaceId="w1" />);
};

beforeEach(() => { mocks.set = { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null }; });
afterEach(cleanup);

describe("TwoStepRulePage (H7 FRD, F9b.1, FR-81)", () => {
  it("asks first, with how many people it stops and what happens to them", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Require two-step…" }));
    const dialog = screen.getByRole("dialog", { name: "Require two-step sign-in in Acme?" });
    expect(dialog.textContent).toContain("3 people don’t have two-step sign-in yet. They all stay signed in, but can’t open Acme until they turn it on.");
    expect(dialog.textContent).not.toContain("SSO");
    expect(mocks.set.mutate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Require two-step" }));
    expect(mocks.set.mutate).toHaveBeenCalledWith({ workspaceId: "w1", required: true }, expect.any(Object));
  });

  it("speaks of one person, of nobody, and of SSO where it is on", () => {
    show({ without: 1, ssoEnabled: true });
    fireEvent.click(screen.getByRole("button", { name: "Require two-step…" }));
    expect(screen.getByRole("dialog").textContent).toContain("1 person doesn’t have two-step sign-in yet. They stay signed in");
    expect(screen.getByRole("dialog").textContent).toContain("this workspace’s SSO");
    cleanup();
    show({ without: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Require two-step…" }));
    expect(screen.getByRole("dialog").textContent).toContain("Everyone here already has two-step sign-in");
  });

  it("sends an owner without two-step to set up their own first", () => {
    show({ ownTwoStep: false });
    const button = screen.getByRole("button", { name: "Require two-step…" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(document.getElementById(button.getAttribute("aria-describedby")!)!.textContent).toContain("Turn on two-step sign-in for your own account first");
    expect(screen.getByRole("link", { name: "Set up your two-step" }).getAttribute("href")).toBe("/settings/security/two-step");
  });

  it("while on, points to who lacks it and asks before stopping", () => {
    show({ required: true });
    expect(screen.getByRole("status").textContent).toBe("Required");
    expect(screen.getByRole("link", { name: "See who in Members" }).getAttribute("href")).toBe("/workspace/w1/members");
    fireEvent.click(screen.getByRole("button", { name: "Stop requiring two-step" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Stop requiring" }));
    expect(mocks.set.mutate).toHaveBeenCalledWith({ workspaceId: "w1", required: false }, expect.any(Object));
  });

  it("shows the server's own reason for a refusal", () => {
    mocks.set.error = { data: { code: "BAD_REQUEST" }, message: "Turn on two-step sign-in for your own account first." };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Require two-step…" }));
    expect(screen.getByRole("alert").textContent).toBe("Turn on two-step sign-in for your own account first.");
  });
});
