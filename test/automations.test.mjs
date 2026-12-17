import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/core/store.mjs";
import { Controller } from "../src/core/controller.mjs";
import { Automations } from "../src/core/automations.mjs";
import { day, minute, nextTime } from "../src/core/automation-schedule.mjs";

const base = {
  name: "Review",
  kind: "agent",
  condition: "always",
  frequency: "interval",
  interval: 10,
  provider: "codex",
  model: "fixture",
  access: "investigate",
  prompt: "Inspect /goal without changing mode",
};
function fixture(t) {
  const store = new Store(":memory:"),
    c = new Controller(store, {}),
    p = store.addProject("scratch", process.cwd(), { scratch: true });
  let now = Date.now();
  const create = () =>
    (c.automations = new Automations(
      c,
      async () => p,
      () => now,
    ));
  const a = create(),
    seen = [],
    events = [];
  c.providers = [
    { id: "codex", connected: true, models: [{ id: "fixture", efforts: [] }] },
  ];
  c.on("event", (e) => events.push(e));
  c.runners.codex = async (ctx) => {
    seen.push(ctx);
    return { status: "completed" };
  };
  t.after(async () => {
    await c.close();
    store.close();
  });
  return {
    a,
    c,
    store,
    events,
    seen,
    create,
    advance: (ms) => (now += ms),
    save: (input = {}) =>
      a.change({ action: "save", input: { ...base, ...input } }).jobs.at(-1),
    settle: async () => {
      await Promise.all([...c.active.values()].map((x) => x.task));
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}
test("wall times survive spring gaps, fall folds and missing month days", () => {
  const next = (iso, time, other = {}) =>
    new Date(
      nextTime(
        { frequency: "daily", zone: "America/Chicago", time, ...other },
        Date.parse(iso),
      ),
    ).toISOString();
  assert.equal(next("2026-03-08T06:00Z", "02:30"), "2026-03-08T08:00:00.000Z");
  assert.equal(next("2026-11-01T06:40Z", "01:30"), "2026-11-02T07:30:00.000Z");
  assert.equal(
    next("2026-02-01T00:00Z", "09:00", { frequency: "monthly", monthday: 31 }),
    "2026-03-31T14:00:00.000Z",
  );
});
test("offline reminders coalesce, ping and stay independent of AI limits", async (t) => {
  const { a, save, advance, create, events } = fixture(t);
  save({ kind: "notify" });
  a.change({ action: "limits", input: { ...a.data.limits, enabled: false } });
  advance(day);
  const b = create();
  await b.tick();
  await b.tick();
  assert.equal(b.data.history.length, 1);
  assert.equal(b.counts().weekly, 0);
  assert.equal(events.filter((e) => e.payload.ping).length, 1);
  assert.equal(b.summary().unread, 1);
});
test("Memory Web issue fingerprint prevents unchanged reviews, new sessions obey caps", async (t) => {
  const { a, c, save, advance, settle, seen } = fixture(t);
  let issues = [];
  c.memoryWeb = {
    api: async () => ({ lastLint: () => ({ issues }) }),
    context: async () => "",
    close: async () => {},
  };
  save({ frequency: "heartbeat", condition: "memory" });
  await a.tick();
  assert.equal(seen.length, 0);
  issues = ["link"];
  await a.tick();
  await settle();
  assert.equal(
    a.data.history[0]?.status,
    "completed",
    JSON.stringify(a.data.history),
  );
  assert.equal(seen[0].mode, "ask");
  assert.match(
    (await seen[0].history("memory_write", {})).error,
    /permissions/,
  );
  advance(11 * minute);
  await a.tick();
  assert.equal(seen.length, 1);
  issues = ["another"];
  await a.tick();
  await settle();
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0].chat.id, seen[1].chat.id);
  a.change({ action: "limits", input: { ...a.data.limits, daily: 2 } });
  advance(11 * minute);
  issues = ["third"];
  await a.tick();
  assert.equal(a.counts().daily, 2);
  assert.match(a.data.jobs[0].wait, /limit/);
});
test("blocked provider waits without rerouting, failed run pauses", async (t) => {
  const { a, c, save, advance, settle } = fixture(t);
  const j = save();
  advance(day);
  c.providers[0].blockReason = "No usage";
  await a.tick();
  assert.equal(j.wait, "No usage");
  assert.equal(a.counts().weekly, 0);
  delete c.providers[0].blockReason;
  c.runners.codex = async () => ({
    status: "failed",
    error: "usage exhausted",
  });
  await a.tick();
  await settle();
  assert.equal(j.enabled, false);
  advance(day);
  await a.tick();
  assert.equal(a.data.history.length, 1);
});
test("restart never replays an interrupted run", async (t) => {
  const { a, save, create, advance } = fixture(t);
  const j = save();
  a.begin(j, "scheduled", true);
  advance(day);
  const b = create();
  await b.tick();
  assert.equal(b.data.jobs[0].enabled, false);
  assert.equal(b.data.history[0].status, "interrupted");
});
test("invalid permissions and unsafe paths rejected before saving", (t) => {
  const { save } = fixture(t);
  for (const patch of [
    { provider: "openrouter" },
    { goal: true },
    { access: "prepare" },
    { path: "../other" },
    { frequency: "heartbeat" },
    { interval: 0 },
  ])
    assert.throws(() => save(patch));
});
test("empty report advances due date without a model", async (t) => {
  const { a, save, c } = fixture(t);
  const j = save({ kind: "report" });
  await a.tick();
  assert.equal(
    a.data.history[0]?.status,
    "completed",
    JSON.stringify(a.data.history),
  );
  assert.equal(a.counts().daily, 0);
  assert.equal(c.failureReports.summary().due, false);
  assert.equal(j.next, Date.parse(j.lastReport) + 30 * day);
});

test("a due report keeps its preview through a limit and groups once on reset", async (t) => {
  const { a, c, store, save } = fixture(t);
  const chat = store.createConversation({ projectId: store.projects()[0].id });
  const r = store.createRun({
    conversationId: chat.id,
    actionId: "prior",
    text: "Task",
    provider: "codex",
    model: "fixture",
  });
  store.appendEvent(chat.id, r.id, "work", {
    kind: "permission-review",
    decision: "deny",
    item: {
      title: "Auto-review declined Codex action",
      description: "Unrelated changes",
    },
  });
  store.setRun(r.id, "completed");
  store.setting("agent-rules", {
    review: {
      primaryProvider: "codex",
      fallbackEnabled: false,
      codex: { model: "fixture" },
    },
  });
  let calls = 0;
  c.providers[0].blockReason = "Quota";
  c.workers.codex = async () => {
    calls++;
    return {
      text: JSON.stringify({
        groups: [
          {
            name: "Denial",
            description: "Permission denied",
            signatures: ["S1"],
            fix: "Review the rules",
          },
        ],
      }),
      usage: { input: 100, output: 50 },
    };
  };
  const j = save({ kind: "report" });
  await a.tick();
  await a.tick();
  assert.ok(j.preview);
  assert.equal(calls, 0);
  const preview = j.preview;
  delete c.providers[0].blockReason;
  await a.tick();
  await c.failureReports.active;
  await a.tick();
  assert.equal(calls, 1);
  assert.equal(a.data.history[0].reportId, preview);
  assert.equal(a.data.history[0].tokens, 150);
  assert.equal(c.failureReports.row(preview).status, "done");
  assert.equal(a.counts().daily, 1);
});
test("concurrent ticks and owner requests don't duplicate an assignment", async (t) => {
  const { a, c, save, advance, settle } = fixture(t);
  const j = save(),
    next = save({ name: "Second" });
  let release;
  c.runners.codex = () =>
    new Promise((resolve) => {
      release = () => resolve({ status: "completed" });
    });
  advance(day);
  await Promise.all([a.tick(), a.tick()]);
  assert.equal(a.active.size, 1);
  assert.equal(a.counts().daily, 1);
  assert.ok(next.wait);
  assert.throws(() => a.change({ action: "run", id: j.id }), /running/);
  assert.throws(
    () =>
      c.switchModel(j.running.chatId, { provider: "codex", model: "fixture" }),
    /scheduled run/,
  );
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  release();
  await settle();
  c.runners.codex = async () => ({ status: "completed" });
  await a.tick();
  await settle();
  assert.equal(a.counts().daily, 2);
  assert.equal(a.data.history.length, 2);
});
test("scheduled preparation does not fall back to a shared folder", async (t) => {
  const { a, store, save, advance, settle, seen } = fixture(t);
  const project = store.addProject("Repo", process.cwd() + "/test");
  a.chatProject = async () => project;
  const j = save({ access: "prepare", projectId: project.id });
  advance(day);
  await a.tick();
  await settle();
  assert.equal(seen.length, 0);
  assert.equal(j.enabled, false);
  assert.match(a.data.history[0].detail, /isolated worktree/);
});
test("new activity excludes automation prompts and renaming preserves the last input", async (t) => {
  const { a, store, save, advance, settle, seen } = fixture(t);
  const j = save({ condition: "activity", frequency: "heartbeat" });
  const chat = store.createConversation({ projectId: store.projects()[0].id });
  store.addMessage({
    conversationId: chat.id,
    role: "user",
    content: "Real request",
  });
  await a.tick();
  await settle();
  assert.equal(seen.length, 1);
  a.change({ action: "save", id: j.id, input: { ...j, name: "Updated" } });
  advance(day);
  await a.tick();
  await settle();
  assert.equal(seen.length, 1);
  store.addMessage({
    conversationId: chat.id,
    role: "user",
    content: "Changed",
  });
  await a.tick();
  await settle();
  assert.equal(seen.length, 2);
});

test("a confirmed timer can resume once after restart, within automatic start limits", async (t) => {
  const { a, c, store, save, advance, settle, create } = fixture(t);
  const project = store.addProject("Repo", process.cwd() + "/test");
  a.chatProject = async () => project;
  c.chatFolder = async () => ({
    ...project,
    worktree: { path: project.path, branch: "test", base: "main" },
  });
  const j = save({ access: "apply", projectId: project.id, followUp: true });
  let calls = 0,
    second;
  c.runners.codex = async (ctx) => {
    calls++;
    if (calls === 2) {
      second = await ctx.history("pause_until", {
        delaySeconds: 30,
        checkpoint: "again",
      });
      return { status: "completed" };
    }
    const paused = await ctx.history("pause_until", {
      delaySeconds: 60,
      checkpoint: "inspect",
    });
    assert.equal(paused.parked, true);
    await new Promise((resolve) =>
      ctx.signal.addEventListener("abort", resolve, { once: true }),
    );
    ctx.watchParked();
    return { status: "cancelled" };
  };
  advance(day);
  await a.tick();
  await settle();
  assert.ok(j.running?.parked, JSON.stringify(a.data.history));
  const b = create();
  b.change({ action: "limits", input: { ...b.data.limits, daily: 1 } });
  const w = store.watchStore.get(j.running.parked);
  c.watchers.now = () => w.expiresAt + 1;
  await c.watchers.tick();
  await settle();
  assert.equal(calls, 1);
  assert.match(b.data.jobs[0].wait, /limit/);
  b.change({ action: "limits", input: { ...b.data.limits, daily: 2 } });
  await c.watchers.tick();
  await settle();
  assert.equal(calls, 2);
  assert.match(second.error, /permissions/);
  assert.equal(b.counts().daily, 2);
  assert.equal(b.data.history[0].status, "completed");
});
