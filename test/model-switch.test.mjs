import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/core/store.mjs";
import { Controller } from "../src/core/controller.mjs";
import { handoffContext, turnProgress } from "../src/core/history.mjs";

const providers = [
  { id: "codex", name: "Codex", models: [{ id: "gpt", name: "GPT", efforts: ["low", "high"] }] },
  { id: "claude", name: "Claude Code", models: [{ id: "opus", name: "Opus", efforts: [] }, { id: "sonnet", name: "Sonnet", efforts: [] }] },
  { id: "cursor", name: "Cursor", models: [{ id: "auto", name: "Auto", efforts: [] }] },
];

async function fixture(t, { mode = "default", provider = "codex", model = "gpt" } = {}) {
  const store = new Store(":memory:"), controller = new Controller(store, {});
  controller.providers = providers;
  const chat = store.createConversation({ projectId: store.addProject("switch", "C:\\model-switch-fixture").id, provider, model, mode });
  t.after(async () => { await controller.close(); store.close(); });
  return { store, controller, chat };
}

const until = async (check) => {
  const deadline = Date.now() + 3000;
  while (!check()) {
    assert.ok(Date.now() < deadline, "timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};
const aborted = (ctx) => new Promise((resolve) => ctx.signal.addEventListener("abort", resolve, { once: true }));

test("switching models on the same provider resumes its session in the same run", async (t) => {
  const { store, controller, chat } = await fixture(t, { provider: "claude", model: "opus" });
  const calls = [];
  let working = false;
  controller.runners.claude = async (ctx) => {
    calls.push({ model: ctx.model, text: ctx.text, session: ctx.session?.id, handoff: ctx.handoff, runId: ctx.runId });
    if (calls.length === 1) {
      ctx.saveSession({ id: "claude-session" });
      working = true;
      await aborted(ctx);
      return { status: "interrupted" };
    }
    return { status: "completed" };
  };
  const run = controller.send(chat.id, { actionId: "same-provider-switch-run", text: "Refactor the parser", provider: "claude", model: "opus" });
  await until(() => working);
  controller.switchModel(chat.id, { provider: "claude", model: "sonnet" });
  await controller.active.get(chat.id)?.task;
  assert.equal(store.run(run.id).status, "completed", store.run(run.id).error);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].runId, run.id);
  assert.equal(calls[1].model, "sonnet");
  assert.equal(calls[1].session, "claude-session");
  assert.equal(calls[1].handoff, "");
  assert.match(calls[1].text, /switched this turn from Claude Code Opus to Claude Code Sonnet/);
  assert.match(calls[1].text, /Original request:\nRefactor the parser/);
  assert.equal(store.run(run.id).model, "sonnet");
  assert.equal(store.conversation(chat.id).model, "sonnet");
});

test("switching to another provider hands over this turn's text and steps", async (t) => {
  const { store, controller, chat } = await fixture(t);
  let working = false, seen;
  controller.runners.codex = async (ctx) => {
    ctx.emit("text", { nativeId: "a", text: "Halfway through the parser rewrite." });
    ctx.emit("work", { provider: "codex", kind: "tool", method: "item/completed", item: { id: "e1", type: "fileChange", status: "completed", changes: [{ path: "src/parser.mjs", kind: { type: "update" }, diff: "+one\n-two\n" }] } });
    ctx.emit("work", { provider: "codex", kind: "tool", method: "item/started", item: { id: "c1", type: "commandExecution", command: "npm test", commandActions: [{ type: "unknown", command: "npm test" }] } });
    working = true;
    await aborted(ctx);
    return { status: "interrupted" };
  };
  controller.runners.claude = async (ctx) => {
    seen = { model: ctx.model, text: ctx.text, handoff: ctx.handoff };
    return { status: "completed" };
  };
  const run = controller.send(chat.id, { actionId: "cross-provider-switch-run", text: "Rewrite the parser", provider: "codex", model: "gpt" });
  await until(() => working);
  assert.throws(() => controller.switchModel(chat.id, { provider: "claude", model: "missing" }), /available model/);
  controller.switchModel(chat.id, { provider: "claude", model: "opus" });
  await controller.active.get(chat.id)?.task;
  assert.equal(store.run(run.id).status, "completed", store.run(run.id).error);
  assert.equal(store.run(run.id).provider, "claude");
  assert.equal(seen.model, "opus");
  assert.match(seen.text, /from Codex GPT to Claude Code Opus/);
  assert.match(seen.handoff, /Halfway through the parser rewrite\./);
  assert.match(seen.handoff, /This turn so far/);
  assert.match(seen.handoff, /edit parser\.mjs \(\+1\/-1\)/);
  assert.match(seen.handoff, /run npm test \[interrupted by the switch/);
  assert.equal(store.conversation(chat.id).provider, "claude");
});

test("a Goal keeps its objective and phases when it switches provider", async (t) => {
  const { store, controller, chat } = await fixture(t, { mode: "goal" });
  let working = false, seen;
  controller.runners.codex = async (ctx) => {
    ctx.saveSession({ id: "codex-thread" });
    ctx.goalState?.("active");
    await ctx.history("update_goal_progress", { phases: [{ label: "Write parser", status: "in_progress" }] }).catch(() => {});
    working = true;
    await aborted(ctx);
    return { status: "interrupted" };
  };
  controller.runners.claude = async (ctx) => {
    seen = { startGoal: ctx.startGoal, goalObjective: ctx.goalObjective, progress: ctx.goalProgress() };
    return { status: "completed" };
  };
  const run = controller.send(chat.id, { actionId: "goal-provider-switch-run", text: "Ship the parser", provider: "codex", model: "gpt" });
  await until(() => working);
  assert.throws(() => controller.switchModel(chat.id, { provider: "cursor", model: "auto" }), /goal mode/i);
  const goalId = store.conversation(chat.id).goalProgress.goalId;
  controller.switchModel(chat.id, { provider: "claude", model: "opus" });
  await controller.active.get(chat.id)?.task;
  assert.equal(store.run(run.id).error, null);
  assert.equal(seen.startGoal, true);
  assert.equal(seen.goalObjective, "Ship the parser");
  assert.equal(seen.progress.goalId, goalId);
  assert.equal(seen.progress.provider, "claude");
  const codexGoal = store.conversation(chat.id).sessions.codex?.goal;
  if (codexGoal) assert.notEqual(codexGoal.status, "active");
});

test("a stopping turn refuses a switch, and an idle chat only saves the choice", async (t) => {
  const { store, controller, chat } = await fixture(t);
  assert.equal(controller.switchModel(chat.id, { provider: "claude", model: "opus" }).provider, "claude");
  assert.equal(store.activeRun(chat.id), undefined);
  let working = false;
  controller.runners.claude = async (ctx) => { working = true; await aborted(ctx); return { status: "interrupted" }; };
  controller.send(chat.id, { actionId: "stopping-switch-run", text: "Work", provider: "claude", model: "opus" });
  await until(() => working);
  const task = controller.active.get(chat.id).task;
  controller.cancel(chat.id);
  assert.throws(() => controller.switchModel(chat.id, { provider: "codex", model: "gpt" }), /stopping/);
  await task;
});

test("handoffs keep the current turn only when asked, and turn progress lists its work", (t) => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const chat = store.createConversation({ projectId: store.addProject("h", "C:\\h").id });
  store.addMessage({ conversationId: chat.id, role: "user", content: "Earlier request" });
  store.addMessage({ conversationId: chat.id, role: "assistant", provider: "codex", model: "gpt", content: "Partial answer" });
  assert.doesNotMatch(handoffContext(store, chat, "claude"), /Partial answer/);
  const current = handoffContext(store, chat, "claude", null, { current: true, progress: "PROGRESS" });
  assert.match(current, /Partial answer/);
  assert.ok(current.indexOf("PROGRESS") < current.indexOf("Earlier request"));
  const progress = turnProgress(
    [{ verb: "read", target: "a.mjs" }, { verb: "edit", target: "b.mjs", added: 2, removed: 1, status: "ok" }, { verb: "run", target: "npm test", status: "failed" }],
    [{ status: " M", file: "b.mjs" }],
  );
  assert.match(progress, /Read or searched 1 times: a\.mjs/);
  assert.match(progress, /edit b\.mjs \(\+2\/-1\)/);
  assert.match(progress, /run npm test \[failed\]/);
  assert.match(progress, /M b\.mjs/);
});
