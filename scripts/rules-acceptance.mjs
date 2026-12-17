// Actual browser/HTTP with an explicitly simulated provider, no inference: the
// Agent rules screen saves and keeps its rules, and a chat is offered no
// hand-off tools.
import { createHarness } from "../src/server.mjs";
import { chooseModel } from "./model-picker-helpers.mjs";
import { chromium, expect } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSidebarMenu } from "./sidebar-helpers.mjs";

const dir = await mkdtemp(join(tmpdir(), "harness-rules-"));
const app = await createHarness({
  dataDir: join(dir, "data"),
  port: 0,
  startProviders: false,
  seedProject: dir,
});
const { controller } = app;
controller.providers = [
  {
    id: "claude",
    name: "Claude Code",
    route: "Fixture",
    connected: true,
    models: [{ id: "opus", name: "Opus", efforts: [] }],
  },
  {
    id: "codex",
    name: "Codex",
    route: "Fixture",
    connected: true,
    models: [{ id: "gpt-6.1-sol", name: "Sol", efforts: [] }],
  },
];
controller.refreshProviders = async () => controller.providers;
// The simulated chat reports which host tools it was offered.
const offered = [];
controller.runners.codex = async (ctx) => {
  offered.push(ctx.tools.map((t) => t.name));
  ctx.emit("text", { nativeId: "reply", text: "Done." });
  return { status: "completed" };
};

const browser = await chromium.launch({ channel: "msedge", headless: true });
const errors = [];
try {
  const page = await (
    await browser.newContext({ viewport: { width: 1512, height: 982 } })
  ).newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(app.runtime.origin + "/#pair=" + app.auth.pairing());
  const rulesButton = page.getByRole("button", { name: /^Agent rules/ }),
    dialog = page.getByRole("dialog", { name: "Agent rules" }),
    instructions = dialog.getByLabel("Instructions for every agent"),
    consult = dialog.getByLabel("Ask the other provider for a second opinion"),
    close = () => dialog.getByLabel("Close dialog").click();

  await openSidebarMenu(page, "Settings");
  await rulesButton.click();
  await expect(
    dialog.getByRole("heading", { name: "Hand off work to a cheaper model" }),
  ).toHaveCount(0);
  await instructions.fill("Keep answers short.");
  await consult.check();
  await dialog.getByRole("button", { name: "Save rules" }).click();
  await expect(dialog.getByRole("status").last()).toContainText("Saved.");
  await close();

  // The choices survive a reload.
  await page.reload();
  await openSidebarMenu(page, "Settings");
  await rulesButton.click();
  await expect(instructions).toHaveValue("Keep answers short.");
  await expect(consult).toBeChecked();
  await page.screenshot({
    path: ".local/screenshots/agent-rules.png",
    fullPage: true,
  });
  await close();

  await chooseModel(page, controller.providers, "codex", "gpt-6.1-sol");
  await page.getByLabel("Message your coding agent").fill("Read the file");
  await page.getByLabel("Send message").click();
  await expect(page.locator(".message.assistant").last()).toContainText(
    "Done.",
  );
  expect(offered).toHaveLength(1);
  expect(offered[0].filter((name) => name.startsWith("delegate_"))).toEqual(
    [],
  );

  expect(errors).toEqual([]);
  console.log(
    "Agent rules checks passed: instructions and consult are saved and kept, no hand-off section is shown, and a chat is offered no hand-off tools. The provider was simulated.",
  );
} finally {
  await browser.close();
  await app.close();
  await rm(dir, { recursive: true, force: true });
}
