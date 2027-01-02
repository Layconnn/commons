import type { Page } from "@playwright/test";

// Chooses an action in the menu at the end of an item's row
// (components/ui/DataTable.tsx), at any width.
export async function chooseRowAction(page: Page, name: string, action: string) {
  await page.getByRole("button", { name: `Actions for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}
