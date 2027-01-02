import { ChakraProvider } from "@chakra-ui/react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";

import { uiSystem } from "@/lib/ui-system";

// For component tests of a list (components/ui/DataTable.tsx). Needs the
// ChakraProvider with uiSystem around what it renders: `renderUi` adds it.

const Provider = ({ children }: { children: ReactNode }) => <ChakraProvider value={uiSystem}>{children}</ChakraProvider>;

/** Testing Library's render, inside the provider the menus need. */
export const renderUi = (ui: ReactElement) => render(ui, { wrapper: Provider });

/** Opens an item's menu and returns it. */
export async function openRowMenu(name: string) {
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  return screen.findByRole("menu");
}

/** Chooses an action in an item's menu. */
export async function chooseRowAction(name: string, action: string) {
  fireEvent.click(within(await openRowMenu(name)).getByRole("menuitem", { name: action }));
  await waitFor(() => { if (screen.queryByRole("menu")) throw new Error("The menu is still open."); });
  // The action runs two frames after the menu has closed (RowMenu).
  await act(() => new Promise((done) => { setTimeout(done, 50); }));
}
