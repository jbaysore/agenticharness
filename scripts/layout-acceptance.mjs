// Isolated browser checks: no provider calls or changes to the user's history.
import { chromium, expect, devices } from "@playwright/test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { resolve } from "node:path";
import { createHarness } from "../src/server.mjs";
import { openSidebarMenu } from "./sidebar-helpers.mjs";

await mkdir(".local/screenshots", { recursive: true });
const dataDir = await mkdtemp(resolve(".local/layout-acceptance-"));
const app = await createHarness({ dataDir, port: 0, startProviders: false });
let browser;
const errors = [];
try {
  const project = app.store.addProject("Sidebar fixture", process.cwd());
  const folderActionProject = app.store.addProject(
    "Folder action fixture",
    resolve(dataDir, "folder-action-project"),
  );
  const chat = app.store.createConversation({
    projectId: project.id,
    title: "Layout check",
  });
  app.store.addMessage({
    conversationId: chat.id,
    role: "user",
    content: "Check the editorial workspace and adjustable sidebars.",
  });
  for (const title of ["Second chat", "Third chat", "Fourth chat"])
    app.store.addMessage({
      conversationId: app.store.createConversation({
        projectId: project.id,
        title,
      }).id,
      role: "user",
      content: `${title} for the side-by-side layout.`,
    });
  app.controller.providers = [
    ["codex", "Codex"],
    ["claude", "Claude Code"],
    ["cursor", "Cursor"],
  ].map(([id, name]) => ({ id, name, connected: true, models: [] }));
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({
    viewport: { width: 1512, height: 982 },
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${app.runtime.origin}/#pair=${app.auth.pairing()}`);
  await expect(page.locator(".welcome")).toBeVisible();
  const left = page.locator(".sidebar");
  // Each main-menu row opens its own menu; Back and Escape return to it.
  const nav = left.getByRole("navigation", { name: "Sidebar menus" });
  const back = left.getByRole("button", { name: "Back to menu", exact: true });
  await nav.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(left.getByRole("button", { name: /^Connections & usage/ })).toBeVisible();
  await expect(back).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(nav.getByRole("button", { name: "Settings", exact: true })).toBeFocused();
  await expect(left).toBeVisible();
  await nav.getByRole("button", { name: "Projects", exact: true }).click();
  await expect(left.getByRole("button", { name: "Add project", exact: true })).toBeVisible();
  await back.click();
  await expect(nav).toBeVisible();
  await openSidebarMenu(page, "Projects");
  const right = page.locator(".work-panel");
  const width = async (locator) =>
    Math.round((await locator.boundingBox()).width);
  const leftHandle = page.getByRole("separator", {
    name: "Resize sidebar",
    exact: true,
  });
  const rightHandle = page.getByRole("separator", {
    name: "Resize work panel",
    exact: true,
  });
  async function drag(handle, delta) {
    const box = await handle.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, { steps: 12 });
    await page.mouse.up();
  }
  async function noOverflow(target = page) {
    expect(
      await target.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const main = await target.locator(".chat-main").boundingBox();
    expect(main.x + main.width).toBeLessThanOrEqual(
      (await target.viewportSize()).width + 1,
    );
    expect(main.y).toBeGreaterThanOrEqual(0);
    expect(main.y + main.height).toBeLessThanOrEqual(
      (await target.viewportSize()).height + 1,
    );
    expect(
      await target.locator(".workspace").evaluate((element) => ({
        overflow: element.scrollHeight - element.clientHeight,
        top: element.scrollTop,
        pageTop: window.scrollY,
      })),
    ).toEqual({ overflow: 0, top: 0, pageTop: 0 });
    for (const box of await target
      .locator(".topbar, .composer-area")
      .evaluateAll((elements) =>
        elements.map((element) => {
          const { top, bottom } = element.getBoundingClientRect();
          return { top, bottom };
        }),
      )) {
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(
        (await target.viewportSize()).height + 1,
      );
    }
  }
  await drag(leftHandle, 80);
  await expect.poll(() => width(left)).toBe(326);
  await drag(rightHandle, -90);
  await expect.poll(() => width(right)).toBe(470);
  await leftHandle.press("ArrowLeft");
  await rightHandle.press("ArrowRight");
  await expect.poll(() => width(left)).toBe(316);
  await expect.poll(() => width(right)).toBe(460);
  await page.getByRole("button", { name: "Layout check", exact: true }).click();
  await expect(left).toBeVisible();
  await page.reload();
  // The open menu is remembered.
  await expect(left.locator(".sidebar-sub-header h2")).toHaveText("Projects");
  await expect.poll(() => width(left)).toBe(316);
  await expect.poll(() => width(right)).toBe(460);
  await page.getByLabel("Collapse sidebar", { exact: true }).click();
  await expect(left).toBeHidden();
  await page.getByLabel("Close work panel", { exact: true }).click();
  await expect(right).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Show sidebar", { exact: true })).toBeVisible();
  await expect(left).toBeHidden();
  await expect(right).toHaveCount(0);
  expect(await width(page.locator(".chat-main"))).toBe(1512);
  await page.getByLabel("Show sidebar", { exact: true }).click();
  await page.getByLabel("Toggle work panel").click();
  await expect.poll(() => width(left)).toBe(316);
  await expect.poll(() => width(right)).toBe(460);
  await noOverflow();
  await page.screenshot({
    path: ".local/screenshots/editorial-desktop.png",
    fullPage: true,
  });

  // Clamp both edges and keep the conversation usable at smaller desktop sizes.
  await page.setViewportSize({ width: 1200, height: 900 });
  await leftHandle.press("End");
  await rightHandle.press("End");
  await expect
    .poll(() => width(page.locator(".chat-main")))
    .toBeGreaterThanOrEqual(390);
  await noOverflow();
  await leftHandle.press("Home");
  await rightHandle.press("Home");
  await expect.poll(() => width(left)).toBe(220);
  await expect.poll(() => width(right)).toBe(320);
  await expect(
    page.getByRole("button", { name: "Terminal", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Close work panel")).toBeVisible();
  await leftHandle.dblclick();
  await rightHandle.dblclick();
  await expect.poll(() => width(left)).toBe(246);
  await expect.poll(() => width(right)).toBe(380);

  // Tablet work panel is an adjustable overlay; desktop preferences survive it.
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(right).toHaveCount(0);
  await page.getByLabel("Toggle work panel").click();
  await drag(rightHandle, -80);
  await expect.poll(() => width(right)).toBe(460);
  await page.keyboard.press("Escape");
  await expect(right).toHaveCount(0);
  await noOverflow();
  await page.setViewportSize({ width: 1512, height: 982 });
  await expect(right).toBeVisible();

  // One to three chats sit side by side; four fill a two-by-two grid.
  // The work panel gives way before a chat does.
  const panes = page.locator(".chat-pane");
  const focused = page.locator(".chat-pane.focused");
  const paneFor = (name) => page.getByRole("region", { name, exact: true });
  const headerFor = (name) => paneFor(name).locator(".pane-header");
  const paneOrder = () =>
    panes.evaluateAll((all) => all.map((p) => p.ariaLabel));
  const sidebarChat = (name) => left.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.evaluate(() => localStorage.removeItem("harness.panes.v1"));
  await page.goto(app.runtime.origin);
  await expect(page.locator(".welcome")).toBeVisible();
  await expect(panes).toHaveCount(1);
  await expect(page.getByLabel("Close pane")).toHaveCount(0);
  // An empty pane is filled rather than split, whichever way the chat is opened.
  await expect(page.getByLabel("Add a pane beside")).toBeDisabled();
  await sidebarChat("Layout check").click({ modifiers: ["Control"] });
  await expect(focused).toHaveAttribute("aria-label", "Layout check");
  await expect(panes).toHaveCount(1);
  await sidebarChat("Second chat").click({ modifiers: ["Control"] });
  await expect(panes).toHaveCount(2);
  await headerFor("Second chat")
    .locator("strong")
    .dragTo(headerFor("Layout check"));
  expect(await paneOrder()).toEqual(["Second chat", "Layout check"]);
  await expect(focused).toHaveAttribute("aria-label", "Second chat");
  await headerFor("Second chat").dragTo(headerFor("Layout check"));
  expect(await paneOrder()).toEqual(["Layout check", "Second chat"]);
  await sidebarChat("Third chat").click({ button: "middle" });
  await expect(panes).toHaveCount(3);
  await expect(focused).toHaveAttribute("aria-label", "Third chat");
  await expect(page.getByLabel("Add a pane beside")).toBeEnabled();
  for (const paneWidth of await panes.evaluateAll((all) =>
    all.map((pane) => pane.getBoundingClientRect().width),
  ))
    expect(paneWidth).toBeGreaterThanOrEqual(390);
  await expect(right).toBeVisible();
  expect(await right.evaluate((el) => getComputedStyle(el).position)).toBe(
    "relative",
  );
  await noOverflow();
  await page.screenshot({
    path: ".local/screenshots/three-panes-desktop.png",
    fullPage: true,
  });
  await sidebarChat("Fourth chat").click({ button: "middle" });
  await expect(panes).toHaveCount(4);
  await expect(page.locator(".pane-strip")).toHaveClass(/quad/);
  await expect(focused).toHaveAttribute("aria-label", "Fourth chat");
  const boxes = await panes.evaluateAll((all) =>
    all.map((pane) => {
      const box = pane.getBoundingClientRect();
      return {
        label: pane.ariaLabel,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      };
    }),
  );
  expect(boxes.map((box) => box.label)).toEqual([
    "Layout check",
    "Second chat",
    "Third chat",
    "Fourth chat",
  ]);
  for (const box of boxes) {
    expect(box.width).toBeGreaterThanOrEqual(390);
    expect(box.height).toBeGreaterThan(0);
  }
  expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(1);
  expect(Math.abs(boxes[2].y - boxes[3].y)).toBeLessThan(1);
  expect(boxes[2].y).toBeGreaterThan(boxes[0].y + boxes[0].height - 1);
  expect(Math.abs(boxes[0].x - boxes[2].x)).toBeLessThan(1);
  expect(Math.abs(boxes[1].x - boxes[3].x)).toBeLessThan(1);
  expect(boxes[1].x).toBeGreaterThan(boxes[0].x);
  await expect(page.getByLabel("Add a pane beside")).toBeDisabled();
  await noOverflow();
  // Four ready composers should leave room for reading even in a short window.
  for (const viewport of [
    { width: 1920, height: 940 },
    { width: 1536, height: 730 },
    { width: 1280, height: 600 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(panes).toHaveCount(4);
    await noOverflow();
    for (const pane of await panes.all()) {
      expect(
        (await pane.locator(".composer-area").boundingBox()).height,
      ).toBeLessThanOrEqual(140); // Includes the 24px context row.
      expect(
        (await pane.locator(".messages").boundingBox()).height,
      ).toBeGreaterThan(100);
    }
  }
  const compactDraft = paneFor("Second chat").getByLabel(
    "Message your coding agent",
  );
  await compactDraft.fill("A long draft\n".repeat(20));
  await expect
    .poll(async () => (await compactDraft.boundingBox()).height)
    .toBe(96);
  await expect(paneFor("Second chat").locator(".context-label")).toHaveText(
    "Not measured",
  );
  await expect(
    paneFor("Second chat").getByLabel("Workspace details"),
  ).toHaveCount(0);
  await compactDraft.fill("");
  await page.screenshot({ path: ".local/screenshots/four-panes-compact.png" });
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.keyboard.press("Alt+4");
  await expect(focused).toHaveAttribute("aria-label", "Fourth chat");
  await expect(focused.getByLabel("Message your coding agent")).toBeFocused();
  await paneFor("Fourth chat").getByLabel("Close pane").click();
  await expect(panes).toHaveCount(3);
  await expect(page.locator(".pane-strip")).not.toHaveClass(/quad/);
  await sidebarChat("Layout check").click();
  await expect(panes).toHaveCount(3);
  await expect(focused).toHaveAttribute("aria-label", "Layout check");
  await page.keyboard.press("Alt+2");
  await expect(focused).toHaveAttribute("aria-label", "Second chat");
  await expect(focused.getByLabel("Message your coding agent")).toBeFocused();
  await page.setViewportSize({ width: 1512, height: 982 });
  await expect(panes).toHaveCount(3);
  await expect(right).toHaveCount(0);
  await page.getByLabel("Toggle work panel").click();
  expect(await right.evaluate((el) => getComputedStyle(el).position)).toBe(
    "fixed",
  );
  await page.keyboard.press("Escape");
  await noOverflow();
  await page.setViewportSize({ width: 1200, height: 900 });
  await expect(panes).toHaveCount(2);
  await expect(focused).toHaveAttribute("aria-label", "Second chat");
  await noOverflow();
  await page.setViewportSize({ width: 1920, height: 1000 });
  await expect(panes).toHaveCount(3);
  await page.reload();
  await expect(panes).toHaveCount(3);
  await expect(focused).toHaveAttribute("aria-label", "Second chat");
  expect(new URL(page.url()).searchParams.get("chat").split(",")).toHaveLength(
    3,
  );

  // Headers move the existing chats, including drafts, and remember their order.
  for (const name of ["Layout check", "Second chat", "Third chat"])
    await paneFor(name)
      .getByLabel("Message your coding agent")
      .fill(`Draft for ${name}`);
  const originalIds = new URL(page.url()).searchParams.get("chat").split(",");
  await headerFor("Layout check").dragTo(headerFor("Third chat"));
  expect(await paneOrder()).toEqual([
    "Second chat",
    "Third chat",
    "Layout check",
  ]);
  await expect(focused).toHaveAttribute("aria-label", "Layout check");
  for (const name of ["Layout check", "Second chat", "Third chat"])
    await expect(
      paneFor(name).getByLabel("Message your coding agent"),
    ).toHaveValue(`Draft for ${name}`);
  expect(new URL(page.url()).searchParams.get("chat").split(",")).toEqual([
    originalIds[1],
    originalIds[2],
    originalIds[0],
  ]);
  await page.reload();
  await expect(panes).toHaveCount(3);
  expect(await paneOrder()).toEqual([
    "Second chat",
    "Third chat",
    "Layout check",
  ]);
  await expect(focused).toHaveAttribute("aria-label", "Layout check");
  await expect(
    paneFor("Layout check").getByLabel("Message your coding agent"),
  ).toHaveValue("Draft for Layout check");

  // Cancelling a real drag clears its highlight without reordering anything.
  const source = await headerFor("Layout check").boundingBox();
  const target = await headerFor("Second chat").boundingBox();
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 12 },
  );
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
  );
  await expect(page.locator(".pane-header.drop-target")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".pane-header.drop-target")).toHaveCount(0);
  expect(await paneOrder()).toEqual([
    "Second chat",
    "Third chat",
    "Layout check",
  ]);

  // An external drag cannot move chats or reuse a cancelled internal drag.
  const external = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "External text");
    return data;
  });
  await headerFor("Second chat").dispatchEvent("dragover", {
    dataTransfer: external,
  });
  await headerFor("Second chat").dispatchEvent("drop", {
    dataTransfer: external,
  });
  await external.dispose();
  expect(await paneOrder()).toEqual([
    "Second chat",
    "Third chat",
    "Layout check",
  ]);
  await paneFor("Layout check")
    .getByLabel("Close pane")
    .dragTo(headerFor("Second chat"));
  await expect(panes).toHaveCount(3);
  expect(await paneOrder()).toEqual([
    "Second chat",
    "Third chat",
    "Layout check",
  ]);
  await headerFor("Layout check").dragTo(headerFor("Second chat"));
  expect(await paneOrder()).toEqual([
    "Layout check",
    "Second chat",
    "Third chat",
  ]);
  await expect(page.locator(".pane-header.drop-target")).toHaveCount(0);

  await panes.nth(2).getByLabel("Close pane").click();
  await panes.nth(1).getByLabel("Close pane").click();
  await expect(panes).toHaveCount(1);
  await expect(focused).toHaveAttribute("aria-label", "Layout check");
  await expect(page.getByLabel("Close pane")).toHaveCount(0);

  // Unused new chats disappear when closed; typed composer text stays as a draft.
  const newChatButton = page.locator("button.new-chat");
  const unusedRow = () =>
    left.locator(`#project-${project.id}-chats .chat-row`, {
      hasText: "New conversation",
    });
  const unusedCount = () =>
    app.store.conversations().filter((c) => c.title === "New conversation")
      .length;
  await newChatButton.click({ modifiers: ["Control"] });
  await expect(panes).toHaveCount(2);
  await expect(unusedRow()).toBeVisible();
  await paneFor("New conversation").getByLabel("Close pane").click();
  await expect(panes).toHaveCount(1);
  await expect.poll(unusedCount).toBe(0);
  await expect(unusedRow()).toHaveCount(0);

  await newChatButton.click({ modifiers: ["Control"] });
  await expect(panes).toHaveCount(2);
  await paneFor("New conversation")
    .getByLabel("Message your coding agent")
    .fill("Keep this draft");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const drafts = JSON.parse(
          sessionStorage.getItem("harness.drafts.v1") || "{}",
        );
        return Object.values(drafts).some((text) =>
          String(text).includes("Keep this draft"),
        );
      }),
    )
    .toBe(true);
  await paneFor("New conversation").getByLabel("Close pane").click();
  await expect(panes).toHaveCount(1);
  await expect.poll(unusedCount).toBe(1);
  await unusedRow().locator(".chat-open").click();
  await expect(focused).toHaveAttribute("aria-label", "New conversation");
  await expect(focused.getByLabel("Message your coding agent")).toHaveValue(
    "Keep this draft",
  );
  await focused.getByLabel("Message your coding agent").fill("");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const drafts = JSON.parse(
          sessionStorage.getItem("harness.drafts.v1") || "{}",
        );
        return Object.values(drafts).some((text) =>
          String(text).includes("Keep this draft"),
        );
      }),
    )
    .toBe(false);
  await sidebarChat("Layout check").click();
  await expect.poll(unusedCount).toBe(0);
  await expect(unusedRow()).toHaveCount(0);

  // A folder action creates a conversation for that folder and opens it.
  await page
    .getByRole("button", {
      name: "New conversation in Folder action fixture",
      exact: true,
    })
    .click();
  await expect(panes).toHaveCount(1);
  await expect(focused).toHaveAttribute("aria-label", "New conversation");
  await expect.poll(() =>
    app.store
      .conversations()
      .some(
        (c) =>
          c.title === "New conversation" &&
          c.project_id === folderActionProject.id,
      ),
  ).toBe(true);
  await expect(page.locator(".project-row.selected")).toContainText(
    "Folder action fixture",
  );
  await expect(
    page.getByLabel("Collapse Folder action fixture", { exact: true }),
  ).toBeVisible();

  // Ctrl-click creates the conversation for the clicked folder beside it.
  await page
    .getByRole("button", {
      name: "New conversation in Sidebar fixture",
      exact: true,
    })
    .click({ modifiers: ["Control"] });
  await expect(panes).toHaveCount(2);
  await expect(focused).toHaveAttribute("aria-label", "New conversation");
  await expect.poll(() =>
    app.store
      .conversations()
      .some(
        (c) =>
          c.title === "New conversation" && c.project_id === project.id,
      ),
  ).toBe(true);

  await focused.getByLabel("Close pane").click();
  await expect(panes).toHaveCount(1);
  await left
    .locator(".project-row")
    .filter({ hasText: "Sidebar fixture" })
    .locator(".project-open")
    .click();
  await sidebarChat("Layout check").click();
  await expect.poll(() =>
    app.store
      .conversations()
      .filter(
        (c) =>
          c.title === "New conversation" &&
          [project.id, folderActionProject.id].includes(c.project_id),
      ).length,
  ).toBe(0);

  await page.setViewportSize({ width: 1512, height: 982 });
  await expect(right).toBeVisible();

  // An older chat jumps to the top when pinned, stays there across reload, and
  // returns to its activity place when unpinned.
  app.store.stampConversation(
    chat.id,
    "2020-01-01T00:00:00.000Z",
    "2020-01-01T00:00:00.000Z",
  );
  await page.reload();
  const projectChats = left.locator(`#project-${project.id}-chats`);
  const layoutRow = projectChats.locator(".chat-row", {
    hasText: "Layout check",
  });
  await expect(projectChats.locator(".chat-open").last()).toHaveText(
    "Layout check",
  );
  await layoutRow.hover();
  await layoutRow
    .getByRole("button", { name: "Pin Layout check", exact: true })
    .click();
  const pinnedGroup = left.getByRole("group", { name: "Pinned chats" });
  await expect(projectChats.locator(".chat-open").first()).toHaveText(
    "Layout check",
  );
  await expect(projectChats.locator(".chat-pin")).toBeVisible();
  expect(app.store.conversation(chat.id).pinned_at).toBeTruthy();
  // Pinned chats are listed on the main menu.
  await back.click();
  await expect(pinnedGroup).toBeVisible();
  await expect(
    pinnedGroup.getByRole("button", { name: "Layout check", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(pinnedGroup).toBeVisible();
  await openSidebarMenu(page, "Projects");
  await expect(projectChats.locator(".chat-open").first()).toHaveText(
    "Layout check",
  );
  await layoutRow.hover();
  await layoutRow
    .getByRole("button", { name: "Unpin Layout check", exact: true })
    .click();
  await expect(pinnedGroup).toHaveCount(0);
  await expect(projectChats.locator(".chat-open").last()).toHaveText(
    "Layout check",
  );
  expect(app.store.conversation(chat.id).pinned_at).toBeNull();

  const mobile = await browser.newContext({
    ...devices["iPhone 13"],
    defaultBrowserType: undefined,
  });
  const phone = await mobile.newPage();
  phone.on("pageerror", (error) => errors.push(error.message));
  await phone.goto(
    `${app.runtime.origin}/?chat=${chat.id}#pair=${app.auth.pairing()}`,
  );
  await expect(phone.getByLabel("Show sidebar", { exact: true })).toBeVisible();
  await expect(phone.locator(".sidebar")).toBeHidden();
  await expect(phone.locator(".work-panel")).toHaveCount(0);
  await expect(phone.locator(".chat-pane")).toHaveCount(1);
  await expect(phone.getByLabel("Add a pane beside")).toHaveCount(0);
  await phone.getByLabel("Show sidebar", { exact: true }).click();
  await expect(phone.locator(".sidebar")).toBeVisible();
  await openSidebarMenu(phone, "Projects");
  await phone
    .getByRole("button", {
      name: "New conversation in Folder action fixture",
      exact: true,
    })
    .click();
  await expect(phone.locator(".sidebar")).toBeHidden();
  await expect(phone.locator(".chat-pane")).toHaveAttribute(
    "aria-label",
    "New conversation",
  );
  await expect.poll(() =>
    app.store
      .conversations()
      .some(
        (c) =>
          c.title === "New conversation" &&
          c.project_id === folderActionProject.id,
      ),
  ).toBe(true);
  await phone.getByLabel("Show sidebar", { exact: true }).click();
  await phone
    .getByLabel("Dismiss sidebar")
    .click({ position: { x: 375, y: 400 } });
  await expect(phone.locator(".sidebar")).toBeHidden();
  await phone.getByLabel("Show sidebar", { exact: true }).click();
  await phone.getByLabel("Collapse sidebar", { exact: true }).click();
  await expect(phone.locator(".sidebar")).toBeHidden();
  await phone.getByLabel("Toggle work panel").click();
  await expect(phone.locator(".work-panel")).toBeVisible();
  expect(await width(phone.locator(".work-panel"))).toBe(390);
  await phone.getByLabel("Close work panel").click();
  await noOverflow(phone);
  await phone.screenshot({
    path: ".local/screenshots/editorial-phone.png",
    fullPage: true,
  });

  // A populated sidebar must scroll inside its column. An implicit auto grid
  // row used to grow to the list's content height, clipping the composer;
  // focusing a chat or following a message link then scrolled the whole grid.
  for (let i = 0; i < 48; i++)
    app.store.createConversation({
      projectId: project.id,
      title: `Sidebar overflow fixture ${i + 1}`,
    });
  for (let i = 0; i < 16; i++)
    app.store.addMessage({
      conversationId: chat.id,
      role: "assistant",
      provider: "codex",
      content:
        `Reply ${i + 1}\n\n` + "A paragraph in the conversation.\n\n".repeat(5),
    });
  await page.reload();
  await expect(page.locator(".message.assistant .reply")).toHaveCount(16);
  const projectList = page.locator(".project-list");
  const transcript = page.locator(".messages");
  await expect(projectChats.locator(".chat-row")).toHaveCount(6);
  for (const count of [12, 24, 48]) {
    await projectChats
      .getByRole("button", { name: `Show ${count / 2} more`, exact: true })
      .click();
    await expect(projectChats.locator(".chat-row")).toHaveCount(count);
  }
  const finalMore = projectChats.getByRole("button", {
    name: /^Show \d+ more$/,
  });
  await finalMore.click();
  await expect(finalMore).toHaveCount(0);
  // Browser chrome and Windows display scaling leave less than 1080 CSS px.
  for (const viewport of [
    { width: 1920, height: 940 },
    { width: 1536, height: 730 },
    { width: 1280, height: 600 },
  ]) {
    await page.setViewportSize(viewport);
    await noOverflow();
    expect(
      await projectList.evaluate(
        (element) => element.scrollHeight > element.clientHeight,
      ),
    ).toBe(true);
    await page.getByLabel("Message your coding agent").focus();
    await noOverflow();
    await transcript.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await page.getByTitle("Link to this message").last().click();
    // Link navigation schedules scrollIntoView after admitting the chat.
    await page.waitForTimeout(150);
    await noOverflow();
    await sidebarChat("Layout check").click();
    await noOverflow();
    await page.getByLabel("Collapse Sidebar fixture", { exact: true }).click();
    await noOverflow();
    await page.getByLabel("Expand Sidebar fixture", { exact: true }).click();
    await noOverflow();
  }
  await page.screenshot({
    path: ".local/screenshots/viewport-populated-sidebar.png",
  });
  await page.setViewportSize({ width: 1512, height: 982 });

  // Broken or disabled storage must not prevent the app from opening.
  await page.evaluate(() =>
    localStorage.setItem("harness.sidebar-layout.v1", "broken json"),
  );
  await page.reload();
  await expect(left).toBeVisible();
  await expect.poll(() => width(left)).toBe(246);
  await page.evaluate(() =>
    localStorage.setItem(
      "harness.sidebar-layout.v1",
      JSON.stringify({ leftWidth: -200, rightWidth: 99999 }),
    ),
  );
  await page.reload();
  await expect.poll(() => width(left)).toBe(220);
  await expect.poll(() => width(right)).toBe(640);
  await page.addInitScript(() => {
    Storage.prototype.getItem = () => {
      throw new Error("Storage disabled");
    };
    Storage.prototype.setItem = () => {
      throw new Error("Storage disabled");
    };
  });
  await page.reload();
  await expect(left).toBeVisible();
  await leftHandle.press("ArrowRight");
  await expect.poll(() => width(left)).toBe(256);
  expect(errors).toEqual([]);
  console.log(
    "Layout checks passed: sidebar menus with Back and Escape, remembered menu, resizing, keyboard bounds, collapse/reopen, persistence, one to three side-by-side chats, a two-by-two grid of four, header drag reordering and cancellation, draft preservation, unused empty chats discarded on close, pin and unpin, responsive layouts, populated-sidebar viewport bounds, storage recovery, and no page errors.",
  );
} finally {
  await browser?.close();
  await app.close();
}
