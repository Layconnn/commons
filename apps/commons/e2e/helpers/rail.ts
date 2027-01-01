import { expect, type Locator, type Page } from "@playwright/test";

// Opens a group's "More" in the side menu, which is closed until someone opens it.
export async function openMore(nav: Locator) {
  const more = nav.getByRole("button", { name: /^More (in|of) / });
  await expect(async () => {
    if (await more.getAttribute("aria-expanded") === "false") await more.click();
    await expect(more).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

// An entry under "More" in one of the side menu's landmarks.
export async function moreLink(page: Page, landmark: "Primary navigation" | "Workspace navigation", name: string) {
  const nav = page.getByRole("navigation", { name: landmark });
  await openMore(nav);
  return nav.getByRole("link", { name, exact: true });
}
