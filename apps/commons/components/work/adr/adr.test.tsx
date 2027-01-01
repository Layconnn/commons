import { ChakraProvider } from "@chakra-ui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCommands } from "@/components/command/commandItems";
import { uiSystem } from "@/lib/ui-system";

import { DecisionNumber } from "./DecisionNumber";
import { DownloadAdrItem } from "./DownloadAdrItem";
import { ExportAdrsDialog } from "./ExportAdrsDialog";
import { PublishAdrsDialog } from "./PublishAdrsDialog";

// ADR export UI (work FRD, F16, FR-71 to FR-75): the number on the record,
// Download as ADR, Export ADRs and Publish to GitHub, and "D7" in Cmd-K.

const W = "c000000000000000000000001";
const X = "c000000000000000000000007";

const mocks = vi.hoisted(() => ({
  status: null as unknown,
  targets: [] as unknown[],
  publishStatus: { connected: true, repoId: null, path: "docs/adr", pullUrl: null, publishedAt: null } as unknown,
  publish: { mutate: vi.fn(), isPending: false, error: null as unknown, data: undefined as unknown },
}));

vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    useUtils: () => ({ adr: { publishStatus: { invalidate: vi.fn() } } }),
    github: { status: { useQuery: () => ({ data: mocks.status }) } },
    adr: {
      publishTargets: { useQuery: () => ({ data: mocks.targets, isLoading: false, error: null, refetch: vi.fn() }) },
      publishStatus: { useQuery: () => ({ data: mocks.publishStatus }) },
      publish: { useMutation: () => mocks.publish },
      byNumber: { useQuery: () => ({ data: undefined }) },
    },
  },
}));

const wrap = (node: ReactNode) => render(<ChakraProvider value={uiSystem}>{node}</ChakraProvider>);

beforeEach(() => {
  mocks.status = { configured: true, canManage: true, connections: [{ id: "g1", accountLogin: "acme", accountType: "Organization", suspended: false, repositoryCount: 2 }] };
  mocks.targets = [
    { repoId: "101", fullName: "acme/app", canWrite: true, missing: null },
    { repoId: "102", fullName: "acme/docs", canWrite: false, missing: "The Commons GitHub App needs Contents and Pull requests write access to acme/docs. Change it in Manage on GitHub." },
  ];
  mocks.publish = { mutate: vi.fn(), isPending: false, error: null, data: undefined };
});
afterEach(cleanup);

describe("DecisionNumber", () => {
  it("shows Decision 7, and nothing without a number", () => {
    wrap(<DecisionNumber number={7} />);
    expect(screen.getByText("Decision 7")).toBeTruthy();
    cleanup();
    const { container } = wrap(<DecisionNumber number={null} />);
    expect(container.textContent).toBe("");
  });
});

describe("DownloadAdrItem", () => {
  it("is a download link to the decision's ADR", () => {
    wrap(<DownloadAdrItem workspaceId={W} decisionId={X} number={7} variant="button" />);
    const link = screen.getByRole("link", { name: "Download as ADR" });
    expect(link.getAttribute("href")).toBe(`/api/decisions/${X}/adr`);
    expect(link.hasAttribute("download")).toBe(true);
  });
});

describe("ExportAdrsDialog", () => {
  it("downloads Decided and Superseded with names by default, and follows the choices", () => {
    wrap(<ExportAdrsDialog workspaceId={W} onClose={vi.fn()} />);
    const zip = () => new URL(screen.getByRole("link", { name: "Download zip" }).getAttribute("href")!, "http://x");
    expect(zip().pathname).toBe(`/api/workspaces/${W}/adr`);
    expect(zip().searchParams.get("statuses")).toBe("DECIDED,SUPERSEDED");
    expect(zip().searchParams.get("names")).toBe("1");
    expect(zip().searchParams.has("types")).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "RFC" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Proposed" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Include people's names/ }));
    expect(zip().searchParams.get("types")).toBe("RFC");
    expect(zip().searchParams.get("statuses")).toBe("PROPOSED,DECIDED,SUPERSEDED");
    expect(zip().searchParams.get("names")).toBe("0");
    fireEvent.click(screen.getByRole("checkbox", { name: "All types" }));
    expect(zip().searchParams.has("types")).toBe(false);
  });

  it("needs a status before downloading", () => {
    wrap(<ExportAdrsDialog workspaceId={W} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Decided" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Superseded" }));
    expect(screen.queryByRole("link", { name: "Download zip" })).toBeNull();
    expect((screen.getByRole("button", { name: "Download zip" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Choose at least one status.")).toBeTruthy();
  });

  it("offers Publish to GitHub to managers with a connection only", () => {
    wrap(<ExportAdrsDialog workspaceId={W} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Publish to GitHub" })).toBeTruthy();
    cleanup();
    mocks.status = { configured: true, canManage: false, connections: [{ id: "g1" }] };
    wrap(<ExportAdrsDialog workspaceId={W} onClose={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Publish to GitHub" })).toBeNull();
  });

  it("says GitHub isn't set up, and downloads still work", () => {
    mocks.status = { configured: false, canManage: true, connections: [] };
    wrap(<ExportAdrsDialog workspaceId={W} onClose={vi.fn()} />);
    expect(screen.getByText(/GitHub isn't set up on this server yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish to GitHub" })).toBeNull();
    expect(screen.getByRole("link", { name: "Download zip" })).toBeTruthy();
  });
});

describe("PublishAdrsDialog", () => {
  it("publishes names off to the folder, with the visibility warning", () => {
    wrap(<PublishAdrsDialog workspaceId={W} onClose={vi.fn()} />);
    expect(screen.getByText(/These files will be visible to everyone who can read/).textContent).toContain("acme/app");
    expect((screen.getByRole("checkbox", { name: /Include people's names/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "Folder" }), { target: { value: "architecture/decisions" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(mocks.publish.mutate).toHaveBeenCalledWith({ workspaceId: W, repoId: "101", path: "architecture/decisions", names: false });
  });

  it("explains a repository without write access and does not publish", () => {
    wrap(<PublishAdrsDialog workspaceId={W} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Repository" }), { target: { value: "102" } });
    expect(screen.getByText(/needs Contents and Pull requests write access to acme\/docs/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("refuses a folder that goes up a level", () => {
    wrap(<PublishAdrsDialog workspaceId={W} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Folder" }), { target: { value: "docs/../secrets" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(mocks.publish.mutate).not.toHaveBeenCalled();
    expect(screen.getByText("The folder can't go up a level.")).toBeTruthy();
  });

  it("links the pull request once published", () => {
    mocks.publish = { ...mocks.publish, data: { pullUrl: "https://github.com/acme/app/pull/6", files: 3, createdPull: true } };
    wrap(<PublishAdrsDialog workspaceId={W} onClose={vi.fn()} />);
    expect(screen.getByText(/Commons opened a pull request with 3 files/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /View the pull request on GitHub/ }).getAttribute("href")).toBe("https://github.com/acme/app/pull/6");
  });
});

describe("Cmd-K", () => {
  const context = (query: string) => ({ workspace: { id: W, name: "Acme" }, workspaces: [], query });
  it("opens decision 7 for decision 7 and D7", () => {
    for (const query of ["decision 7", "D7"]) {
      const item = buildCommands(context(query)).find((entry) => entry.id === "decision-number-7");
      expect(item).toMatchObject({ group: "Decisions", label: "Open decision 7", href: `/workspace/${W}/d/7` });
    }
    expect(buildCommands(context("design")).some((entry) => entry.id.startsWith("decision-number-"))).toBe(false);
  });
});
