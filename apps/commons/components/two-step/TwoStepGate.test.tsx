import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ enabled: false, push: vi.fn(), leave: vi.fn(), openWorkspace: vi.fn(), enable: undefined as undefined | ((codes: string[]) => void), cancel: undefined as undefined | (() => void) }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/components/settings/TwoStepSettings", () => ({
  SetUp: ({ onEnabled, onCancel }: { onEnabled: (codes: string[]) => void; onCancel: () => void }) => { mocks.enable = onEnabled; mocks.cancel = onCancel; return <p>Scan this</p>; },
  RecoveryCodes: ({ codes, doneLabel, onDone }: { codes: string[]; doneLabel: string; onDone: () => void }) => <div>{codes.join(" ")}<button type="button" onClick={onDone}>{doneLabel}</button></div>,
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ invalidate: vi.fn(), security: { twoStep: { invalidate: vi.fn() } }, workspace: { getById: { invalidate: mocks.openWorkspace }, listForUser: { invalidate: vi.fn() } } }),
    security: { twoStep: { useQuery: () => ({ data: { enabled: mocks.enabled }, refetch: vi.fn() }) } },
    workspace: { leave: { useMutation: () => ({ mutate: mocks.leave, reset: vi.fn(), isPending: false, error: null }) } },
  },
}));

import { TwoStepGate } from "./TwoStepGate";

const settingUp = vi.fn();
const show = () => render(<TwoStepGate workspaceId="w1" workspaceName="Acme" onSettingUp={settingUp} />);

beforeEach(() => { mocks.enabled = false; for (const fn of [mocks.push, mocks.leave, mocks.openWorkspace, settingUp]) fn.mockReset(); });
afterEach(cleanup);

describe("TwoStepGate (H7 FRD, F9b.2, FR-82)", () => {
  it("names the workspace, says why, and holds on until the recovery codes are saved", async () => {
    show();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Acme requires two-step sign-in");
    expect(screen.getByRole("link", { name: "Go to Home" }).getAttribute("href")).toBe("/workspace");
    fireEvent.click(screen.getByRole("button", { name: "Set up two-step" }));
    expect(settingUp).toHaveBeenLastCalledWith(true);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Set up two-step sign-in" }));
    act(() => mocks.enable!(["abcde-fghjk"]));
    expect(screen.getByText("abcde-fghjk")).toBeTruthy();
    // Still here: nothing was opened and the page was not given up.
    expect(mocks.openWorkspace).not.toHaveBeenCalled();
    expect(settingUp).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Open Acme" }));
    await waitFor(() => expect(settingUp).toHaveBeenLastCalledWith(false));
    expect(mocks.openWorkspace).toHaveBeenCalledWith({ workspaceId: "w1" });
  });

  it("gives the page up when the set-up is cancelled", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Set up two-step" }));
    act(() => mocks.cancel!());
    expect(settingUp).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("button", { name: "Set up two-step" })).toBeTruthy();
  });

  it("opens at once for someone who turned it on elsewhere", () => {
    mocks.enabled = true;
    show();
    expect(screen.queryByRole("button", { name: "Set up two-step" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open Acme" })).toBeTruthy();
  });

  it("lets them leave instead, after asking", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Leave Acme" }));
    expect(mocks.leave).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Leave Acme?" })).getByRole("button", { name: "Leave workspace" }));
    expect(mocks.leave).toHaveBeenCalledWith({ workspaceId: "w1" }, expect.any(Object));
  });
});
