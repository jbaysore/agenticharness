// The sidebar shows a main menu; Projects, Recents, Terminals and Settings
// each open their own menu with a Back button. Open one from wherever the
// sidebar is, since the chosen menu is remembered across reloads.
export async function openSidebarMenu(page, name) {
  const header = page.locator(".sidebar .sidebar-sub-header h2");
  if (
    (await header.isVisible()) &&
    (await header.textContent())?.trim() === name
  )
    return;
  await showSidebarMain(page);
  await page
    .locator(".sidebar")
    .getByRole("navigation", { name: "Sidebar menus" })
    .getByRole("button", { name, exact: true })
    .click();
  await header.filter({ hasText: name }).waitFor();
}

export async function showSidebarMain(page) {
  const back = page
    .locator(".sidebar")
    .getByRole("button", { name: "Back to menu", exact: true });
  if (await back.isVisible()) await back.click();
}
