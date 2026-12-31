import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageMeta, PageVerification } from "@repo/validators/page";
import { uiSystem } from "@/lib/ui-system";

// Verified pages (knowledge FRD, F13, FR-59 to FR-63): the badge, the verify
// menu and the "Needs you" actions.

type Mutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; error: null | { message: string; data?: { code?: string } } };
const mutation = (): Mutation => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });
const mocks = vi.hoisted(() => ({ actions: {} as { verify: Mutation; remove: Mutation } }));
vi.mock("@/hooks/usePageVerify", () => ({ usePageVerifyActions: () => mocks.actions }));

import { VerifiedBadge } from "./VerifiedBadge";
import { VerifyMenu } from "./VerifyMenu";
import { VerifyNeedActions } from "./VerifyNeedActions";

const owner = { canRead: true, canComment: true, canEdit: true, canManage: true, canTrash: true, canVerify: true };
const reader = { ...owner, canEdit: false, canManage: false, canTrash: false, canVerify: false };
const page = (overrides: Partial<PageMeta> = {}): PageMeta => ({
  id: "cpage00000000000000000001", workspaceId: "cws0000000000000000000001", kind: "DOC", title: "Runbook", icon: null, access: "WORKSPACE",
  parentId: null, databaseId: null, isTemplate: false, fromTemplate: null, createdBy: { id: "u1", label: "Ada" }, owner: { id: "u1", label: "Ada" }, editors: [],
  createdAt: new Date(), lastEditedAt: null, lastEditedLabel: null, archivedAt: null, wordCount: 3, breadcrumbs: [], viewer: owner,
  verification: null, counts: { children: 0, comments: 0, backlinks: 0, decisions: 0 }, ...overrides,
});
const verification = (overrides: Partial<PageVerification> = {}): PageVerification => ({
  verifiedAt: new Date("2027-01-03T10:00:00Z"), verifiedByLabel: "Ada", verifiedUntil: new Date("2027-04-03T00:00:00Z"), expired: false, editedSinceBy: 0, ...overrides,
});
const wrap = (node: ReactNode) => <ChakraProvider value={uiSystem}>{node}</ChakraProvider>;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mocks.actions = { verify: mutation(), remove: mutation() };
});
afterEach(() => cleanup());

describe("VerifiedBadge", () => {
  it("renders nothing for an unverified page", () => {
    const { container } = render(<VerifiedBadge page={page()} />);
    expect(container.innerHTML).toBe("");
  });

  it("says who verified it and until when (FR-59)", () => {
    render(<VerifiedBadge page={page({ verification: verification() })} />);
    expect(screen.getByText("Verified by Ada · until 3 Apr 2027")).toBeTruthy();
    expect(screen.queryByText(/Edited since verified/)).toBeNull();
  });

  it("reads Needs review to everyone once it ran out, keeping who verified it for screen readers (FR-60)", () => {
    render(<VerifiedBadge page={page({ viewer: reader, verification: verification({ expired: true }) })} />);
    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(screen.getByText(/Verified by Ada until 3 Apr 2027/).className).toContain("sr-only");
  });

  it("counts the people who edited since (FR-61)", () => {
    const { rerender } = render(<VerifiedBadge page={page({ verification: verification({ editedSinceBy: 1 }) })} />);
    expect(screen.getByText("Edited since verified by 1 person")).toBeTruthy();
    rerender(<VerifiedBadge page={page({ verification: verification({ editedSinceBy: 3 }) })} />);
    expect(screen.getByText("Edited since verified by 3 people")).toBeTruthy();
  });
});

describe("VerifyMenu", () => {
  it("is offered only to the owner and managers, never on private pages, templates or the trash (FR-59)", () => {
    for (const overrides of [{ viewer: reader }, { access: "PRIVATE" as const }, { isTemplate: true }, { archivedAt: new Date() }]) {
      const { container } = render(wrap(<VerifyMenu page={page(overrides)} />));
      expect(container.querySelector("button")).toBeNull();
      cleanup();
    }
  });

  it("verifies for a preset period and announces it", async () => {
    const user = userEvent.setup();
    render(wrap(<VerifyMenu page={page()} />));
    await user.click(screen.getByRole("button", { name: /^Verify/ }));
    expect(screen.queryByRole("menuitem", { name: /Remove verification/ })).toBeNull();
    await user.click(await screen.findByRole("menuitem", { name: "Verify for 90 days" }));
    expect(mocks.actions.verify.mutate).toHaveBeenCalledWith({ pageId: "cpage00000000000000000001", days: 90 }, expect.anything());
    const options = mocks.actions.verify.mutate.mock.calls[0]![1] as { onSuccess: (result: PageVerification) => void };
    options.onSuccess(verification({ verifiedUntil: new Date("2027-04-03T00:00:00Z") }));
    expect(await screen.findByText("Verified until 3 Apr 2027.")).toBeTruthy();
  });

  it("verifies again or removes a verification (FR-62)", async () => {
    const user = userEvent.setup();
    render(wrap(<VerifyMenu page={page({ verification: verification({ expired: true }) })} />));
    await user.click(screen.getByRole("button", { name: /Verification/ }));
    expect(await screen.findByRole("menuitem", { name: "Verify again for 1 year" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Remove verification" }));
    expect(mocks.actions.remove.mutate).toHaveBeenCalledWith({ pageId: "cpage00000000000000000001" }, expect.anything());
  });

  it("asks for an owner first when the owner left (FR-63)", async () => {
    const user = userEvent.setup();
    render(wrap(<VerifyMenu page={page({ owner: null })} />));
    await user.click(screen.getByRole("button", { name: /^Verify/ }));
    const item = await screen.findByRole("menuitem", { name: "Choose an owner before verifying" });
    expect(item.getAttribute("data-disabled")).not.toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Verify for 30 days" })).toBeNull();
  });

  it("verifies until a chosen date from tomorrow up to two years ahead", async () => {
    const user = userEvent.setup();
    render(wrap(<VerifyMenu page={page()} />));
    await user.click(screen.getByRole("button", { name: /^Verify/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Verify until a date…" }));
    const dialog = await screen.findByRole("dialog", { name: "Verify until a date" });
    const input = dialog.querySelector<HTMLInputElement>("input[type=date]")!;
    fireEvent.change(input, { target: { value: "2000-01-01" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verify" }));
    expect(screen.getByText("Choose a date from tomorrow up to two years ahead.")).toBeTruthy();
    expect(mocks.actions.verify.mutate).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: input.min } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verify" }));
    expect(mocks.actions.verify.mutate).toHaveBeenCalledWith({ pageId: "cpage00000000000000000001", until: input.min }, expect.anything());
  });

  it("shows the server's reason when it refuses", async () => {
    mocks.actions.verify.error = { message: "Choose an owner for this page before verifying it.", data: { code: "BAD_REQUEST" } };
    render(wrap(<VerifyMenu page={page()} />));
    expect(screen.getByRole("alert").textContent).toBe("Choose an owner for this page before verifying it.");
  });
});

describe("VerifyNeedActions", () => {
  it("verifies again from Needs you (FR-60, FR-62)", async () => {
    const user = userEvent.setup();
    render(wrap(<VerifyNeedActions pageId="cpage00000000000000000002" title="Runbook" />));
    await user.click(screen.getByRole("button", { name: "Verify again: Runbook" }));
    await user.click(await screen.findByRole("menuitem", { name: "For 180 days" }));
    expect(mocks.actions.verify.mutate).toHaveBeenCalledWith({ pageId: "cpage00000000000000000002", days: 180 }, expect.anything());
  });
});
