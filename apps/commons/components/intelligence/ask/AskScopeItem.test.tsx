import { ChakraProvider, Menu, Portal } from "@chakra-ui/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ aiState: "ready" as string | undefined }));
vi.mock("@/components/intelligence/useAiState", () => ({ useAiState: () => ({ data: mocks.aiState ? { state: mocks.aiState } : undefined }) }));

import { uiSystem } from "@/lib/ui-system";

import { AskScopeItem } from "./AskScopeItem";

// "Ask about this decision / page / channel" (H6 FRD, F4.1, FR-25, FR-26).

const ws = "c000000000000000000000001";
const id = "c000000000000000000000002";

beforeEach(() => {
  mocks.aiState = "ready";
  // The menu positions itself; jsdom has no ResizeObserver.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(cleanup);

describe("AskScopeItem", () => {
  it("opens Ask with the scope and its name", () => {
    render(<AskScopeItem workspaceId={ws} kind="decision" id={id} label="Use Postgres for search" variant="button" />);
    const link = screen.getByRole("link", { name: "Ask about this decision" });
    expect(link.getAttribute("href")).toBe(`/workspace/${ws}/ask?scope=decision%3A${id}&label=Use+Postgres+for+search`);
  });

  it("is a menu item in a menu", async () => {
    render(<ChakraProvider value={uiSystem}><Menu.Root><Menu.Trigger>Page menu</Menu.Trigger><Portal><Menu.Positioner><Menu.Content>
      <AskScopeItem workspaceId={ws} kind="page" id={id} label="Search design" />
    </Menu.Content></Menu.Positioner></Portal></Menu.Root></ChakraProvider>);
    await userEvent.setup().click(screen.getByRole("button", { name: "Page menu" }));
    const item = await screen.findByRole("menuitem", { name: "Ask about this page" });
    expect(item.getAttribute("href")).toBe(`/workspace/${ws}/ask?scope=page%3A${id}&label=Search+design`);
  });

  it("stays while the state loads, and is absent when the member hides AI features (FR-4)", () => {
    mocks.aiState = undefined;
    render(<AskScopeItem workspaceId={ws} kind="channel" id={id} label="#product" variant="button" />);
    expect(screen.getByRole("link", { name: "Ask about this channel" })).toBeTruthy();
    cleanup();
    mocks.aiState = "hidden";
    render(<AskScopeItem workspaceId={ws} kind="channel" id={id} label="#product" variant="button" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
