import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DataTable } from "@/components/ui/DataTable";
import { chooseRowAction, openRowMenu } from "@/components/ui/rowMenu.testing";
import { uiSystem } from "@/lib/ui-system";

const mocks = vi.hoisted(() => ({ role: "MEMBER", mayFinalize: false, save: vi.fn(), remove: vi.fn(), push: vi.fn(), write: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/useWorkspace", () => ({ useWorkspaceDetail: () => ({ data: { viewerRole: mocks.role } }) }));
vi.mock("@/hooks/useCapabilities", () => ({ useCapabilities: () => ({ can: () => mocks.mayFinalize }) }));
vi.mock("@/hooks/useAdr", () => ({ adrDownloadUrl: (id: string) => `/api/decisions/${id}/adr` }));
vi.mock("@/components/scheduling/RemindMeItem", () => ({ RemindMeDialog: () => <div role="dialog" aria-label="Remind me" /> }));
vi.mock("@/hooks/useSaved", async (original) => ({
  ...(await original<typeof import("@/hooks/useSaved")>()),
  useSavedIds: () => ({ data: { discussionIds: [], commentIds: [], decisionIds: ["d2"], pageIds: [] } }),
  useSetSaved: () => ({ mutate: mocks.save, isPending: false, error: null }),
}));
vi.mock("@/lib/trpc/api-client", () => ({ trpc: {} }));
vi.mock("@/hooks/useDecision", () => ({
  useDecisionDetail: (_workspaceId: string, id: string) => ({ data: { id, question: "Which stack?", version: 3, status: "PROPOSED" } }),
  useDecisionActions: () => ({ remove: { mutateAsync: mocks.remove, isPending: false, error: null } }),
}));

import { useDecisionRows, type DecisionRow } from "./useDecisionRows";

const rows: DecisionRow[] = [
  { id: "d1", question: "Which stack?", status: "PROPOSED", createdById: "u1", number: null },
  { id: "d2", question: "Ship on Friday", status: "DECIDED", createdById: "u2", number: 7 },
];
function List() {
  const { actions, dialogs } = useDecisionRows("w1");
  return <>
    <DataTable label="Decisions" rows={rows} rowKey={(row) => row.id} rowName={(row) => row.question!} columns={[{ key: "question", header: "Decision", cell: (row) => row.question }]} actions={actions} details={false} />
    {dialogs}
  </>;
}
const view = () => render(<ChakraProvider value={uiSystem}><List /></ChakraProvider>);
const labels = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((item) => item.textContent?.trim());

describe("useDecisionRows", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    Object.assign(mocks, { role: "MEMBER", mayFinalize: false });
    mocks.remove.mockReset().mockResolvedValue({});
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("offers a member their own proposal's deletion, and not someone else's decision's", async () => {
    view();
    expect(labels(await openRowMenu("Which stack?"))).toEqual(["Copy link", "Save for later", "Remind me", "Delete proposal"]);
    cleanup();
    view();
    expect(labels(await openRowMenu("Ship on Friday"))).toEqual(["Copy link", "Remove from Saved", "Remind me", "Download as ADR"]);
  });

  it("offers a manager everything the record does", async () => {
    Object.assign(mocks, { role: "ADMIN", mayFinalize: true });
    view();
    expect(labels(await openRowMenu("Ship on Friday"))).toEqual(["Copy link", "Remove from Saved", "Remind me", "Download as ADR", "Supersede", "Delete decision"]);
  });

  it("deletes from its dialog with the record's version, and stays on the list", async () => {
    view();
    await chooseRowAction("Which stack?", "Delete proposal");
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ workspaceId: "w1", decisionId: "d1", expectedVersion: 3 }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByText("Decision deleted.")).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
