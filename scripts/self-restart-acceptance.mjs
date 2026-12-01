// Browser reconnection with a simulated provider; no inference or live data.
import { createHarness } from "../src/server.mjs";
import { chooseModel } from "./model-picker-helpers.mjs";
import { chromium, expect } from "@playwright/test";
import { mkdtemp, mkdir, rm, stat, utimes } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

const dataDir = await mkdtemp(join(tmpdir(), "harness-restart-browser-"));
const client = resolve("dist/app.js"),
  original = await stat(client);
let app, browser, releaseWorkspace, releaseSecondary;
const start = async (port = 0) => {
  const host = await createHarness({
    dataDir,
    port,
    startProviders: false,
    seedProject: dataDir,
  });
  host.controller.providers = [
    {
      id: "codex",
      name: "Restart fixture",
      connected: true,
      models: [{ id: "fixture", name: "No inference", efforts: [] }],
      capabilities: {},
    },
  ];
  host.controller.runners.codex = async (ctx) => {
    ctx.emit("text", { nativeId: randomUUID(), text: "Fixture complete." });
    return { status: "completed" };
  };
  return host;
};
try {
  app = await start();
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage(),
    errors = [];
  let allowUse = true,
    delayWorkspace = false,
    waitingLoads = 0,
    replacementRevision;
  const workspaceReady = new Promise((resolve) => {
    releaseWorkspace = resolve;
  });
  await page.route("**/health", async (route) => {
    try {
      const response = await route.fetch();
      const health = await response.json();
      await route.fulfill({
        response,
        json: {
          ...health, acceptingWork: allowUse && health.acceptingWork,
          revision: replacementRevision ?? health.revision,
        },
      });
    } catch {
      await route.abort().catch(() => {});
    }
  });
  await page.route("**/api/state", async (route) => {
    if (delayWorkspace) {
      waitingLoads++;
      await workspaceReady;
    }
    await route.continue().catch(() => {});
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(app.runtime.origin);
  await chooseModel(page, app.controller.providers, "codex", "fixture");
  const input = page.locator(".chat-pane.focused").getByLabel("Message your coding agent");
  await input.fill("Create a fixture chat");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.getByText("Fixture complete.", { exact: true }).first(),
  ).toBeVisible();
  await input.fill("Unsent draft survives a Harness update");
  const goalChat = app.store.conversations()[0];
  app.store.setGoalState(goalChat.id, "codex", app.store.conversationSnapshot(goalChat.id).runs[0].id, "unknown");
  app.store.updateConversation(goalChat.id, { sessions: { codex: { ...app.store.conversation(goalChat.id).sessions.codex, id: "fixture-goal" } } });
  app.controller.pauseRunners.codex = async () => "paused";
  app.controller.event(
    goalChat.id,
    null,
    "chat",
    app.store.conversation(goalChat.id),
  );
  await expect(
    page.getByText("This Goal has not been confirmed stopped", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Stop work", exact: true }),
  ).toBeVisible();
  // A pause also settles when the event stream is disconnected.
  await page.route("**/api/events?*", (route) => route.abort());
  await page.reload();
  await expect(input).toHaveValue("Unsent draft survives a Harness update");
  await page.getByRole("button", { name: "Stop work", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Stop work", exact: true }),
  ).not.toBeVisible();
  if (app.store.restartBlockingGoals().length)
    throw new Error("Explicit Stop did not release the unconfirmed Goal hold");
  await expect(input).toHaveValue("Unsent draft survives a Harness update");
  await page.unroute("**/api/events?*");
  await page.reload();
  await expect(input).toHaveValue("Unsent draft survives a Harness update");
  await page.evaluate(() => {
    window.restartBrowserMarker = true;
  });
  const waiting = {
    id: "browser-fixture",
    status: "waiting",
    gated: false,
    activeRevision: "3ab49d2".padEnd(40, "0"),
    target: "a17e645".padEnd(40, "0"),
    hostInstance: app.runtime.instanceId,
    blockers: ["Unfinished or unconfirmed Goal sessions", "Open terminals"],
  };
  const gated = { ...waiting, gated: true, blockers: [] };
  app.controller.event(null, null, "self-restart", waiting);
  await expect(
    page.getByRole("status", { name: "Harness update status" }),
  ).toContainText("open terminals");
  await expect(
    page.getByRole("status", { name: "Harness update status" }),
  ).toContainText("unfinished or unconfirmed goal sessions");
  const dialog = page.getByRole("dialog", { name: "Harness is restarting" });
  const currentStep = (modal = dialog) => modal.locator('[aria-current="step"]');
  const percent = (name, modal = dialog) =>
    modal.getByRole("progressbar", { name }).getAttribute("aria-valuenow").then(Number);
  const expectVersions = async () => {
    await expect(dialog.getByText("Current version")).toBeVisible();
    await expect(dialog.getByText("3ab49d2", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Update version")).toBeVisible();
    await expect(dialog.getByText("a17e645", { exact: true })).toBeVisible();
  };
  await expect(dialog).not.toBeVisible();
  await input.press("End");
  await input.press("!");
  await expect(input).toHaveValue("Unsent draft survives a Harness update!");
  await input.press("Backspace");
  await page.getByLabel("Upload files").setInputFiles({
    name: "restart-draft.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Keep this with the draft."),
  });
  const attachment = page.getByLabel("Remove restart-draft.txt");
  await expect(attachment).toBeVisible();

  // A write can reach the new gate before its live status reaches the browser.
  const messages = "**/api/chats/*/messages";
  let rejectedAction;
  const rejectMessage = (route) => {
    rejectedAction = route.request().postDataJSON().actionId;
    return route.fulfill({
      status: 503,
      json: {
        error: "Harness is restarting. Your message can be retried with the same action ID.",
        restarting: true,
        selfRestart: gated,
      },
    });
  };
  await page.route(messages, rejectMessage);
  allowUse = false;
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(currentStep()).toContainText("Back up workspace");
  await expectVersions();
  await expect(
    page.getByRole("alert").filter({ hasText: "same action ID" }),
  ).toHaveCount(0);
  await expect(input).toHaveValue("Unsent draft survives a Harness update");
  await expect(attachment).toBeAttached();
  await page.unroute(messages, rejectMessage);

  await expect(input).not.toBeFocused();
  app.controller.event(null, null, "self-restart", waiting);
  const updateWaiting = page.getByRole("dialog", { name: "Update is waiting" });
  await expect(updateWaiting.getByRole("status")).toContainText("wait until Harness can restart safely");
  allowUse = true;
  await expect(updateWaiting).not.toBeVisible();
  await expect(dialog).not.toBeVisible();
  await input.focus();
  await expect(input).toBeFocused();

  // The same update can acquire the gate again while its phase is still waiting.
  const sendButton = page.locator(".chat-pane.focused")
    .getByRole("button", { name: "Send message", exact: true });
  const bounds = await sendButton.boundingBox();
  allowUse = false;
  app.controller.event(null, null, "self-restart", gated);
  await expect(dialog).toBeVisible();
  await expect(currentStep()).toContainText("Back up workspace");
  await expect(dialog.locator('[data-state="complete"]')).toHaveCount(0);
  // Back-up completeness comes from the host and never goes back.
  app.controller.event(null, null, "self-restart", { ...gated, progress: 40 });
  await expect(currentStep()).toContainText("In progress · 40%");
  app.controller.event(null, null, "self-restart", { ...gated, progress: 20 });
  await expect.poll(() => percent("Back up workspace")).toBe(40);
  expect(await percent("Restart Harness")).toBe(0);
  await expect(dialog.getByText("Pending · 0%")).toHaveCount(2);
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue("Unsent draft survives a Harness update");
  await expect(dialog.getByRole("status")).toContainText("backing up your workspace");
  await expect(
    dialog.getByRole("button", { name: "Close dialog" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(dialog).toBeVisible();
  await expect
    .poll(() => dialog.evaluate((node) => node.matches(":modal")))
    .toBe(true);
  await expect(currentStep().locator(".restart-step-icon")).toHaveCSS("animation-name", "restart-step-pulse");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(currentStep().locator(".restart-step-icon")).toHaveCSS("animation-name", "none");
  await mkdir(resolve(".local/screenshots"), { recursive: true });
  await page.screenshot({
    path: resolve(".local/screenshots/restart-progress-desktop.png"),
  });
  const steps = dialog.getByRole("list", { name: "Restart stages" });
  await expect(steps).toHaveCSS("grid-template-columns", /^\S+ \S+ \S+$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => {
      const bounds = await dialog.boundingBox();
      return bounds && bounds.x >= 12 && bounds.x + bounds.width <= 378;
    })
    .toBe(true);
  await expect(steps).toHaveCSS("grid-template-columns", /^\S+$/);
  await page.screenshot({
    path: resolve(".local/screenshots/restart-progress-mobile.png"),
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  app.controller.event(null, null, "self-restart", {
    ...gated,
    status: "restarting",
  });
  await expect(currentStep()).toContainText("Restart Harness");
  await expect(dialog.locator('[data-state="complete"]')).toContainText("Back up workspace");
  await expect(dialog.locator('[data-state="complete"]')).toContainText("Complete · 100%");
  expect(await percent("Back up workspace")).toBe(100);
  await expect(dialog.getByRole("status")).toContainText("Waiting to reconnect to Harness");
  const { port, instanceId } = app.runtime;
  const secondary = app.store.createConversation({ projectId: goalChat.project_id, title: "Secondary fixture chat" });
  await page.evaluate(({ primaryId, secondaryId }) => {
    history.replaceState(null, "", "/?chat=" + [primaryId, secondaryId].join(","));
  }, { primaryId: goalChat.id, secondaryId: secondary.id });
  let secondaryRequested = false;
  const secondaryReady = new Promise((resolve) => { releaseSecondary = resolve; });
  await page.route("**/api/chats/" + secondary.id, async (route) => {
    secondaryRequested = true;
    await secondaryReady;
    await route.continue().catch(() => {});
  });
  const beforeBuild = await fetch(app.runtime.origin + "/health").then((r) =>
    r.json(),
  );
  await app.close();
  await expect(dialog).toBeVisible();
  await expect(currentStep()).toContainText("Restart Harness");
  // The old host stopping is the first restart milestone the browser can see.
  await expect.poll(() => percent("Restart Harness")).toBe(30);
  // Simulate a separately prepared client arriving with the replacement host.
  // Only this worktree's ignored build output changes; the live app is untouched.
  await utimes(client, original.atime, new Date(original.mtimeMs + 10000));
  app = await start(port);
  if (app.runtime.instanceId === instanceId)
    throw new Error("Fixture did not replace its host");
  // A new host answering but not yet accepting work is nearly done.
  await expect.poll(() => percent("Restart Harness")).toBe(85);
  const afterBuild = await fetch(app.runtime.origin + "/health").then((r) =>
    r.json(),
  );
  if (beforeBuild.build === afterBuild.build)
    throw new Error("Fixture did not change the client fingerprint");
  app.controller.event(null, null, "self-restart", {
    id: "browser-fixture",
    status: "updated",
    blockers: [],
  });
  // Readiness of the host alone must not uncover a client still loading its
  // workspace. The session marker carries the modal across the actual reload.
  delayWorkspace = true;
  replacementRevision = waiting.target;
  allowUse = true;
  await expect
    .poll(
      () =>
        page
          .evaluate(() => window.restartBrowserMarker ?? false)
          .catch((error) => {
            // The poll can overlap the reload it is waiting for.
            if (error.message.includes("Execution context was destroyed"))
              return true;
            throw error;
          }),
      {
        timeout: 20000,
      },
    )
    .toBe(false);
  await expect.poll(() => waitingLoads).toBeGreaterThan(0);
  expect(await page.evaluate(() => {
    const marker = JSON.parse(sessionStorage.getItem("harness.restart-progress.v1"));
    return marker?.verifiedHost?.revision;
  })).toBe(waiting.target);
  await expect(dialog).toBeVisible();
  await expect(currentStep()).toContainText("Reload chats");
  await expect(dialog.locator('[data-state="complete"]')).toHaveCount(2);
  expect(await percent("Restart Harness")).toBe(100);
  await expect.poll(() => percent("Reload chats")).toBeGreaterThan(0);
  expect(await percent("Reload chats")).toBeLessThan(100);
  await expectVersions();
  releaseWorkspace();
  await expect(dialog).not.toBeVisible({ timeout: 15000 });
  await expect.poll(() => secondaryRequested).toBe(true);
  await expect(page.getByText("Loading chat…", { exact: true })).toBeVisible();
  const modalMs = await page.evaluate(() =>
    performance.getEntriesByName("harness:restart-modal-dismissed").at(-1)?.detail.elapsedMs,
  );
  expect(modalMs).toBeGreaterThan(0);
  console.log(`Fixture restart modal visible for ${modalMs} ms (includes simulated downtime).`);
  releaseSecondary();
  await expect(page.getByText("Loading chat…", { exact: true })).not.toBeVisible();
  await expect(input).toHaveValue("Unsent draft survives a Harness update");
  await expect(attachment).toBeVisible();
  const chat = app.store.conversation(goalChat.id);
  if (app.store.messages(chat.id).filter((m) => m.role === "user").length !== 1)
    throw new Error("A message was replayed during reconnect");
  allowUse = false;
  app.controller.event(null, null, "self-restart", {
    id: "recovery-fixture",
    status: "recovering",
    blockers: [],
  });
  const recovering = page.getByRole("dialog", { name: "Restoring Harness" });
  await expect(recovering).toBeVisible();
  await expect(currentStep(recovering)).toContainText("Restore previous version");
  await expect(recovering.getByRole("status")).toContainText("restoring the previous version");
  app.controller.event(null, null, "self-restart", {
    id: "recovery-fixture",
    status: "failed",
    blockers: [],
    error: "Fixture startup failed",
  });
  await expect(recovering).toBeVisible();
  allowUse = true;
  await expect(recovering).not.toBeVisible({ timeout: 15000 });
  await input.focus();
  await expect(input).toBeFocused();
  const retried = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().endsWith("/messages"),
  );
  await sendButton.click();
  const retry = (await retried).postDataJSON();
  if (!rejectedAction || retry.actionId !== rejectedAction)
    throw new Error("The draft retry changed its action ID");
  if (retry.attachments.length !== 1)
    throw new Error("The draft retry lost its attachment");
  if ("rejectedByRestart" in retry)
    throw new Error("The draft retry sent a browser-only field");
  await expect(input).toHaveValue("");

  // A marker from the earlier UI did not contain a phase or version details.
  allowUse = false;
  await page.evaluate(() => sessionStorage.setItem("harness.restart-progress.v1",
    JSON.stringify({ id: "legacy-fixture", status: "restarting" })));
  await page.reload();
  await expect(currentStep()).toContainText("Restart Harness");
  allowUse = true;
  await expect(dialog).not.toBeVisible();
  if (errors.length) throw new Error(errors.join("\n"));
  console.log(
    "Passed: restart stages and their completeness, versions, admission lock, second attempt, rollback, reduced motion, desktop/mobile layout, host/client reload, and draft recovery without replay; no inference.",
  );
} finally {
  releaseWorkspace?.();
  releaseSecondary?.();
  await browser?.close();
  await app?.close();
  await utimes(client, original.atime, original.mtime);
  await rm(dataDir, { recursive: true, force: true });
}
