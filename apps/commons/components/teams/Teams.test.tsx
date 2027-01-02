import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { chooseRowAction, openRowMenu, renderUi as render } from "@/components/ui/rowMenu.testing";
import userEvent from "@testing-library/user-event";

import type { TeamView } from "@repo/validators/enterprise";

// Teams (H7 FR-7 to FR-13): the directory and its dialog, a team's page and
// people, teams in a channel, the owning team controls, and how a team's
// @handle reads in text.
const mocks = vi.hoisted(() => {
  const mutation = () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as unknown, data: undefined as unknown });
  return {
    push: vi.fn(), replace: vi.fn(), message: vi.fn(),
    manage: true,
    active: [] as unknown[], archived: [] as unknown[],
    team: null as unknown, teamError: null as unknown,
    inChannel: [] as unknown[], memberships: [] as unknown[],
    people: [] as unknown[],
    create: mutation(), update: mutation(), setArchived: mutation(), addMembers: mutation(), removeMember: mutation(), setLead: mutation(), addToChannel: mutation(), removeFromChannel: mutation(),
    setTeam: mutation(), taskUpdate: mutation(),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }), useParams: () => ({ workspaceId: "w1" }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/components/direct/useDirect", () => ({ useOpenDirect: () => ({ open: mocks.message, isPending: false, error: null }), directError: () => null }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u-me", name: "Maya Chen", username: "maya", avatarKey: null } }) }));
vi.mock("@/hooks/useCapabilities", () => ({ useCapabilities: () => ({ can: () => mocks.manage }) }));
vi.mock("@/hooks/useMentionMembers", () => ({ useMentionMembers: () => ({ data: mocks.people, isLoading: false }) }));
vi.mock("@/hooks/useChannels", () => ({ useSidebarChannels: () => ({ channels: [] }) }));
vi.mock("@/hooks/useDecisionDetails", () => ({ useDecisionDetailsActions: () => ({ setTeam: mocks.setTeam }) }));
vi.mock("@/hooks/useTask", () => ({ useTaskActions: () => ({ update: mocks.taskUpdate }), taskError: () => null }));
vi.mock("@/hooks/useTeams", async (original) => ({
  ...(await original<typeof import("@/hooks/useTeams")>()),
  useTeams: (_id: string, options?: { archived?: boolean; enabled?: boolean }) => ({ data: options?.enabled === false ? undefined : options?.archived ? mocks.archived : mocks.active, isLoading: false, isFetching: false, error: null, refetch: vi.fn() }),
  useTeamById: (_id: string, teamId: string | null) => [...mocks.active, ...mocks.archived].find((team) => (team as { id: string }).id === teamId) ?? null,
  useTeamActions: () => mocks,
}));
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: {
    team: {
      get: { useQuery: () => ({ data: mocks.team, error: mocks.teamError, isLoading: false, isFetching: false, refetch: vi.fn() }) },
      inChannel: { useQuery: () => ({ data: mocks.inChannel }) },
      memberships: { useQuery: () => ({ data: mocks.memberships }) },
      owned: { useInfiniteQuery: () => ({ data: { pages: [{ items: [{ kind: "decision", id: "d1", ref: "D12", title: "Which database?", status: "PROPOSED", href: "/workspace/w1/decisions/d1", updatedAt: new Date() }], nextCursor: null }] }, hasNextPage: false }) },
    },
    channel: { browse: { useQuery: () => ({ data: [{ id: "c-general", name: "general" }, { id: "c-design", name: "design" }] }) } },
  },
}));

import { Markdown } from "@/components/common/Markdown";
import { TeamHandlesContext } from "@/components/common/team-handles-context";
import { AddTeamToChannel } from "./AddTeamToChannel";
import { DecisionTeamField } from "./DecisionTeamField";
import { MemberTeams } from "./MemberTeams";
import { TaskTeamField } from "./TaskTeamField";
import { TeamPage } from "./TeamPage";
import { TeamSelect } from "./TeamSelect";
import { TeamsDirectory } from "./TeamsDirectory";

const ada = { userId: "u-ada", label: "Ada Lovelace", username: "ada", avatarKey: null, isLead: true, addedAt: new Date() };
const sam = { ...ada, userId: "u-sam", label: "Sam Okoro", username: "sam", isLead: false };
const platform = { id: "t1", handle: "platform", name: "Platform", memberCount: 2, archived: false, description: "Runs the platform", leads: [ada], mine: true };
const old = { ...platform, id: "t2", handle: "legacy", name: "Legacy", archived: true };
const view: TeamView = { ...platform, workspaceId: "w1", members: [ada, sam], channels: [], canManage: true, canManageMembers: true, createdAt: new Date(), updatedAt: new Date() };

beforeEach(() => {
  Object.assign(mocks, { manage: true, active: [platform], archived: [old], team: view, teamError: null, inChannel: [], memberships: [], people: [{ id: "u-sam", name: "Sam Okoro", username: "sam", avatarKey: null }] });
  for (const value of Object.values(mocks)) if (value && typeof value === "object" && "mutate" in value) { (value as { mutate: ReturnType<typeof vi.fn> }).mutate.mockReset(); }
  mocks.push.mockReset();
});
afterEach(() => cleanup());

describe("TeamsDirectory", () => {
  it("lists active teams, and archived ones behind the filter", async () => {
    const user = userEvent.setup();
    render(<TeamsDirectory workspaceId="w1" />);
    expect(screen.getByRole("link", { name: "Platform" }).getAttribute("href")).toBe("/workspace/w1/teams/platform");
    expect(screen.queryByRole("link", { name: "Legacy" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Archived" }));
    expect(screen.getByRole("link", { name: "Legacy" })).toBeTruthy();
  });

  it("edits and archives a team from its row, for managers only", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<TeamsDirectory workspaceId="w1" />);
    expect(screen.getByRole("link", { name: "Open: Platform" }).getAttribute("href")).toBe("/workspace/w1/teams/platform");
    await chooseRowAction("Platform", "Archive team");
    await user.click(within(await screen.findByRole("dialog", { name: "Archive Platform?" })).getByRole("button", { name: "Archive team" }));
    expect(mocks.setArchived.mutate.mock.calls[0]![0]).toEqual({ teamId: "t1", archived: true });
    unmount();
    mocks.manage = false;
    render(<TeamsDirectory workspaceId="w1" />);
    expect(within(await openRowMenu("Platform")).getAllByRole("menuitem").map((item) => item.textContent?.trim())).toEqual(["Open", "View details"]);
  });

  it("says what teams are for when there are none, and offers New team only to managers", () => {
    mocks.active = [];
    mocks.manage = false;
    render(<TeamsDirectory workspaceId="w1" />);
    expect(screen.getByText("No teams yet.")).toBeTruthy();
    expect(screen.getByText("Teams let you mention a group, give it a channel and see what it owns.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New team" })).toBeNull();
  });

  it("creates a team with a handle from its name, people and a lead", async () => {
    const user = userEvent.setup();
    render(<TeamsDirectory workspaceId="w1" />);
    await user.click(screen.getByRole("button", { name: "New team" }));
    const dialog = screen.getByRole("dialog", { name: "New team" });
    await user.click(within(dialog).getByRole("button", { name: "Create team" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Name the team.");
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Design Ops");
    expect((within(dialog).getByRole("textbox", { name: "Handle" }) as HTMLInputElement).value).toBe("design-ops");
    const members = within(dialog).getByRole("list", { name: "Members" });
    // The viewer can add themselves.
    expect(within(members).getByRole("button", { name: /Maya Chen \(you\)/ })).toBeTruthy();
    await user.click(within(members).getByRole("button", { name: /Sam Okoro/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Sam Okoro" }));
    await user.click(within(dialog).getByRole("button", { name: "Create team" }));
    expect(mocks.create.mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", name: "Design Ops", handle: "design-ops", description: undefined, memberIds: ["u-sam"], leadIds: ["u-sam"] });
  }, 20_000);
});

describe("TeamPage", () => {
  it("shows leads first and changes people", async () => {
    const user = userEvent.setup();
    render(<TeamPage workspaceId="w1" handle="platform" />);
    expect(screen.getByRole("heading", { level: 1, name: "Platform" })).toBeTruthy();
    const rows = within(screen.getByRole("table", { name: "Team members" })).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringContaining("Ada Lovelace"), expect.stringContaining("Sam Okoro")]);
    await user.click(screen.getByRole("button", { name: "Message: Sam Okoro" }));
    expect(mocks.message).toHaveBeenCalledWith(["u-sam"]);
    mocks.setLead.mutate.mockImplementation((_input, options) => options.onSuccess());
    await chooseRowAction("Sam Okoro", "Make lead");
    await user.click(within(await screen.findByRole("dialog", { name: "Make Sam Okoro a lead?" })).getByRole("button", { name: "Make lead" }));
    expect(mocks.setLead.mutate.mock.calls[0]![0]).toEqual({ teamId: "t1", userId: "u-sam", lead: true });
    await chooseRowAction("Sam Okoro", "Remove from team");
    expect(mocks.removeMember.mutate).not.toHaveBeenCalled();
    await user.click(within(await screen.findByRole("dialog", { name: "Remove Sam Okoro from Platform?" })).getByRole("button", { name: "Remove from team" }));
    expect(mocks.removeMember.mutate.mock.calls[0]![0]).toEqual({ teamId: "t1", userId: "u-sam" });
  });

  it("moves between tabs with the arrow keys and lists what the team owns", async () => {
    const user = userEvent.setup();
    render(<TeamPage workspaceId="w1" handle="platform" />);
    screen.getByRole("tab", { name: "Members" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Decisions" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("link", { name: "Which database?" }).getAttribute("href")).toBe("/workspace/w1/decisions/d1");
    await user.keyboard("{End}");
    await user.selectOptions(screen.getByRole("combobox", { name: "Channel" }), "c-design");
    expect(screen.queryByRole("option", { name: "#general" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add to channel" }));
    expect(mocks.addToChannel.mutate.mock.calls[0]![0]).toEqual({ teamId: "t1", conversationId: "c-design" });
  });

  it("is read only for members who don't manage it, and when it is archived", () => {
    mocks.team = { ...view, canManage: false, canManageMembers: false };
    const { rerender } = render(<TeamPage workspaceId="w1" handle="platform" />);
    for (const name of ["Edit", "Archive", "Add people"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByRole("button", { name: "Actions for Ada Lovelace" })).toBeTruthy();
    mocks.team = { ...view, archived: true };
    rerender(<TeamPage workspaceId="w1" handle="platform" />);
    expect(screen.getByRole("button", { name: "Restore" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add people" })).toBeNull();
  });

  it("says when there is no such team", () => {
    mocks.team = undefined;
    mocks.teamError = { data: { code: "NOT_FOUND" } };
    render(<TeamPage workspaceId="w1" handle="nope" />);
    expect(screen.getByText("Team not found.")).toBeTruthy();
  });
});

describe("teams elsewhere", () => {
  it("adds a team to a channel and asks before removing one", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AddTeamToChannel workspaceId="w1" conversationId="c1" canManage />);
    await user.selectOptions(screen.getByRole("combobox", { name: "Team to add" }), "t1");
    await user.click(screen.getByRole("button", { name: "Add a team" }));
    expect(mocks.addToChannel.mutate.mock.calls[0]![0]).toEqual({ teamId: "t1", conversationId: "c1" });
    mocks.inChannel = [platform];
    rerender(<AddTeamToChannel workspaceId="w1" conversationId="c1" canManage />);
    await user.click(screen.getByRole("button", { name: "Remove @platform from this channel" }));
    expect(screen.getByText("People who joined only through this team will leave the channel.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove @platform, confirm" }));
    expect(mocks.removeFromChannel.mutate).toHaveBeenCalled();
    cleanup();
    mocks.inChannel = [];
    expect(render(<AddTeamToChannel workspaceId="w1" conversationId="c1" canManage={false} />).container.innerHTML).toBe("");
  });

  it("chooses an owning team; an archived one stays shown; nothing shows without teams", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender, container } = render(<TeamSelect workspaceId="w1" value={null} onChange={onChange} />);
    await user.selectOptions(screen.getByRole("combobox", { name: /^Team/ }), "t1");
    expect(onChange).toHaveBeenCalledWith("t1");
    rerender(<TeamSelect workspaceId="w1" value="t2" onChange={onChange} />);
    expect(screen.getByRole("option", { name: "Legacy (archived)" })).toBeTruthy();
    mocks.active = [];
    rerender(<TeamSelect workspaceId="w1" value={null} onChange={onChange} />);
    expect(container.innerHTML).toBe("");
  });

  it("saves a decision's and a task's team", async () => {
    const user = userEvent.setup();
    render(<><DecisionTeamField workspaceId="w1" decisionId="d1" version={3} teamId={null} editable /><TaskTeamField workspaceId="w1" taskId="k1" teamId="t1" /></>);
    await user.selectOptions(screen.getByRole("combobox", { name: "Choose the team that owns this decision" }), "t1");
    expect(mocks.setTeam.mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", decisionId: "d1", expectedVersion: 3, teamId: "t1" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Team" }), "");
    expect(mocks.taskUpdate.mutate.mock.calls[0]![0]).toEqual({ workspaceId: "w1", taskId: "k1", teamId: null });
  });

  it("shows a member's teams", async () => {
    mocks.memberships = [{ teamId: "t1", userId: "u-ada", isLead: true }];
    render(<MemberTeams workspaceId="w1" userId="u-ada" />);
    await waitFor(() => expect(screen.getByRole("link").textContent).toBe("@platform· Lead"));
  });

  it("marks active teams in text, dashes included, and leaves archived ones plain", () => {
    const { container } = render(<TeamHandlesContext.Provider value={{ active: new Set(["design-ops", "qa"]), archived: new Set(["legacy"]) }}>
      <Markdown text="@design-ops, @qa and @legacy with @ada and @me" />
    </TeamHandlesContext.Provider>);
    expect([...container.querySelectorAll(".mention")].map((node) => node.textContent)).toEqual(["@design-ops", "@qa", "@ada"]);
  });
});
