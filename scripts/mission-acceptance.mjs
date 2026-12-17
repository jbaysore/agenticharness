import { chromium, expect } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHarness } from "../src/server.mjs";

const dataDir = await mkdtemp(join(tmpdir(), "mission-ui-"));
const app = await createHarness({ dataDir, port: 0, startProviders: false });
let browser;
try {
  const { store } = app;
  const first = store.addProject("Studio", process.cwd());
  const second = store.addProject("Reports", dataDir);
  const make = (project, title, options) =>
    store.createConversation({ projectId: project.id, title, ...options }).id;
  const working = make(first, "Review the release", { mode: "goal" });
  const waiting = make(first, "Choose a template", { provider: "claude" });
  const watched = make(second, "Publish report");
  make(second, "Older conversation", { createdAt: "2020-01-01T00:00:00.000Z" });
  const run = (id, provider, text) =>
    store.createRun({
      conversationId: id,
      provider,
      text,
      actionId: id,
      model: "fixture",
    });
  const goal = run(
    working,
    "codex",
    "Review release notes and verify the package.",
  );
  store.beginGoalProgress(working, "codex", goal.id);
  store.saveGoalProgress(working, {
    ...store.conversation(working).goalProgress,
    status: "active",
    phases: [{ status: "in_progress", label: "Review release notes" }],
  });
  const question = run(
    waiting,
    "claude",
    "Choose the template for our next report.",
  );
  store.addApproval(waiting, question.id, "claude", {
    kind: "question",
    questions: [{ question: "Which template should I use?" }],
  });
  const watch = {
    id: "fixture",
    chatId: watched,
    kind: "ci",
    status: "pending",
    createdAt: Date.now(),
    commit: "abc123456",
  };
  store.watchStore.save(watch);
  app.controller.providers = ["codex", "claude"].map((id, i) => ({
    id,
    name: i ? "Claude Code" : "Codex",
    connected: true,
    models: [],
    usage: {
      windows: [
        {
          windowMinutes: 300,
          usedPercent: i ? 83 : 31,
          resetsAt: Date.now() + 3600000,
        },
      ],
    },
  }));
  const finish = () =>
    app.controller.event(watched, null, "watch", {
      watch: store.watchStore.save({
        ...watch,
        status: "success",
        resultAt: new Date().toISOString(),
      }),
    });
  const url = app.runtime.origin + "/#pair=" + app.auth.pairing();
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1600, height: 940 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await expect(page.locator(".welcome")).toBeVisible();
  await page.keyboard.press("Alt+m");
  await page.keyboard.press("Alt+m");
  const pane = page.locator(".mission-pane");
  await expect(pane).toHaveCount(1);
  const cards = pane.locator(".mission-card");
  await expect(cards).toHaveCount(3);
  await expect(pane.locator(".mission-counts strong")).toHaveText([
    "1",
    "1",
    "1",
    "0",
    "0",
  ]);
  await expect(pane.getByText("Which template should I use?")).toBeVisible();
  await expect(pane.locator(".goal-progress")).toBeVisible();
  const needs = pane.getByRole("button", { name: /Needs you/i });
  await needs.click();
  await expect(cards).toHaveCount(1);
  await needs.click();
  await pane.getByRole("button", { name: "Reports" }).click();
  await expect(cards).toHaveCount(1);
  await pane.getByLabel("Show older").check();
  await expect(cards).toHaveCount(2);
  await pane.getByRole("button", { name: "All", exact: true }).click();
  const open = pane.getByRole("button", { name: /Review the release/ });
  await open.click();
  await open.click();
  await expect(page.locator(".chat-pane")).toHaveCount(2);
  await page.reload();
  await expect(pane).toBeVisible();
  await expect(pane.getByLabel("Show older")).toBeChecked();
  await expect(pane.getByText("CI abc1234 pending")).toBeVisible();
  finish();
  await expect(pane.getByText("CI abc1234 ✓")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press("Alt+m");
  await expect(pane).toBeVisible();
  expect(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  expect(errors).toEqual([]);
} finally {
  await browser?.close();
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
}
