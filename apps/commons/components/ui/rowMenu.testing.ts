import { ChakraProvider } from "@chakra-ui/react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactElement, type ReactNode } from "react";

import { uiSystem } from "@/lib/ui-system";

// For component tests of a list (components/ui/DataTable.tsx). Needs the
// ChakraProvider with uiSystem around what it renders: `renderUi` adds it.

const Provider = ({ children }: { children: ReactNode }) => createElement(ChakraProvider, { value: uiSystem, children });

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
}
