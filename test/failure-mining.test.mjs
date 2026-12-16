import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/core/store.mjs";
import { Controller } from "../src/core/controller.mjs";
import {
  commandHead,
  mineFailures,
  normalize,
  reportMaterial,
  taxonomy,
} from "../src/core/failure-mining.mjs";
import { WorkerUnavailable } from "../src/providers/workers.mjs";
import { GOAL_RESUME_TEXT } from "../src/core/modes.mjs";

const haiku = { provider: "claude", model: "haiku", effort: null };
const providers = [
  {
    id: "claude",
    name: "Claude",
    connected: true,
    models: [{ id: "haiku", name: "Haiku" }],
  },
];

// One chat with one moment of each kind the report looks for, plus things it
// must ignore: a search that found nothing and a usage limit.
function history(store) {
  const project = store.addProject("Repo", process.cwd());
  const chat = store.createConversation({
    projectId: project.id,
    title: "Fix the build",
  });
  let turn = 0;
  const run = (status, error = null) => {
    const r = store.createRun({
      conversationId: chat.id,
      actionId: "turn-" + ++turn,
      provider: "codex",
      model: "gpt",
      text: "Make the tests pass",
    });
    store.setRun(r.id, status, null, error);
    return r.id;
  };
  const work = (runId, payload) =>
    store.appendEvent(chat.id, runId, "work", payload);
  const first = run("completed");
  work(first, {
    kind: "permission-review",
    decision: "deny",
    item: {
      title: "Auto-review declined Codex action",
      description: "This edits the shared project folder 42 times.",
    },
  });
  work(first, {
    kind: "permission-review",
    decision: "allow",
    item: { description: "Fine." },
  });
  for (const exitCode of [1, 1])
    work(first, {
      kind: "host-command",
      id: "c" + Math.random(),
      command: "npm test",
      exitCode,
    });
  work(first, {
    kind: "host-command",
    id: "search",
    command: "rg -n missing src",
    exitCode: 1,
  });
  work(first, {
    kind: "host-command",
    id: "ok",
    command: "npm run build",
    exitCode: 0,
  });
  work(first, {
    kind: "land-result",
    result: { landed: false },
    item: {
      title: "Not landed",
      description: "Your commits conflict with work already on main.",
    },
  });
  work(first, {
    kind: "cancellation",
    state: "requested",
    text: "Stop requested.",
  });
  work(first, { kind: "cancellation", state: "acknowledged" });
  store.addMessage({
    conversationId: chat.id,
    role: "assistant",
    content: "I rewrote the parser.",
  });
  store.addMessage({
    conversationId: chat.id,
    role: "user",
    content: "No, don't touch the parser.",
  });
  store.addMessage({
    conversationId: chat.id,
    role: "assistant",
    content: "Reverted.",
  });
  store.addMessage({
    conversationId: chat.id,
    role: "user",
    content: "Thanks, looks good.",
  });
  store.addMessage({
    conversationId: chat.id,
    role: "assistant",
    content: "Paused.",
  });
  store.addMessage({
    conversationId: chat.id,
    role: "user",
    content: GOAL_RESUME_TEXT,
  });
  store.addMessage({
    conversationId: chat.id,
    role: "assistant",
    content: "Renamed the module.",
  });
  store.addMessage({
    conversationId: chat.id,
    role: "user",
    content: "Why did you rename it? Revert that.",
  });
  store.addMessage({
    conversationId: chat.id,
    role: "assistant",
    content: "Which partition layout?",
  });
  store.addMessage({
    conversationId: chat.id,
    role: "user",
    content: "I don't really understand partitions, explain briefly.",
  });
  run("failed", "Included Codex quota is exhausted.");
  run("failed", "The agent did not confirm suspension.");
  run("interrupted");
  for (const title of [
    "Goal active: x",
    "Goal paused: x",
    "Goal paused: x",
    "Goal active: x",
    "Goal paused: x",
  ])
    work(first, { kind: "goal", item: { title } });
  work(first, {
    kind: "billing-stop",
    reason: "Included Codex quota is exhausted.",
  });
  return chat;
}

test("normalizes text and finds the command a shell line runs", () => {
  assert.equal(
    normalize("Failed at C:\\repo\\src\\a.mjs line 42 (abc1234f)"),
    "failed at path line n hash",
  );
  assert.equal(commandHead("npm.cmd run typecheck"), "npm run");
  assert.equal(
    commandHead(
      `"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'git status --short'`,
    ),
    "git status",
  );
  assert.equal(commandHead("cd web && npx vitest run"), "npx vitest");
  assert.equal(commandHead("node --test test/a.test.mjs"), "node --test");
});

test("mines each kind of failure moment and sets usage limits apart", () => {
  const store = new Store(":memory:");
  const chat = history(store);
  const mined = mineFailures(store.db);
  const keys = Object.fromEntries(mined.signatures.map((s) => [s.key, s]));
  assert.equal(
    keys["auto-review:this edits the shared project folder"].count,
    1,
  );
  assert.equal(keys["command:npm test:failed"].count, 2);
  assert.equal(keys["repeated:npm test"].count, 1);
  assert.ok(
    !Object.keys(keys).some((k) => k.startsWith("command:rg")),
    "a search with no match is not a failure",
  );
  assert.ok(
    !Object.keys(keys).some((k) => k.startsWith("command:npm run")),
    "a passing command is not a failure",
  );
  assert.equal(keys["land:conflicts with main"].count, 1);
  assert.equal(keys["stop:" + chat.id].count, 1);
  // Harness's own Goal resume text is not a correction, and one chat's
  // corrections keep more than one example.
  assert.equal(keys["correction:" + chat.id].count, 2);
  assert.match(
    keys["correction:" + chat.id].examples[0].excerpt,
    /don't touch the parser/,
  );
  assert.match(
    keys["correction:" + chat.id].examples[1].excerpt,
    /Why did you rename it/,
  );
  assert.equal(
    keys["run-failed:the agent did not confirm suspension"].count,
    1,
  );
  assert.equal(keys["run-interrupted"].count, 1);
  assert.equal(keys["goal-paused-repeatedly"].count, 1);
  assert.equal(
    keys["goal-paused-repeatedly"].examples[0].title,
    "Fix the build",
  );
  assert.deepEqual(mined.environment.map((e) => [e.key, e.count]).sort(), [
    ["billing-stop", 1],
    ["run:included codex quota is exhausted", 1],
  ]);
  assert.equal(mined.totals.denials, 1);
  assert.ok(mined.signatures.every((s, i) => s.id === "S" + (i + 1)));
  // A later window holds only what came after it.
  assert.equal(
    mineFailures(store.db, { fromEvent: mined.window.toEvent }).signatureCount,
    0,
  );
  store.close();
});

test("material stops at the budget, most frequent first", () => {
  const signatures = Array.from({ length: 50 }, (_, i) => ({
    id: "S" + (i + 1),
    detector: "tools-checks",
    key: "k" + i,
    label: "Command failed: thing " + i,
    count: 50 - i,
    chats: 1,
    examples: [{ excerpt: "x".repeat(400) }],
  }));
  const material = reportMaterial(signatures, 2000);
  assert.ok(material.tokens <= 2000);
  assert.ok(material.included.length > 0 && material.included.length < 50);
  assert.equal(material.included[0], "S1");
  assert.equal(material.left, 50 - material.included.length);
  assert.match(material.task, /\[S1\]/);
});

test("the model's grouping is checked against what the host sent", () => {
  const signatures = [
    { id: "S1", count: 10, examples: [{ excerpt: "a" }] },
    { id: "S2", count: 3, examples: [{ excerpt: "b" }] },
    { id: "S3", count: 1, examples: [{ excerpt: "c" }] },
  ];
  const answer = `Here you go: {"groups":[
    {"name":"Small","description":"d","signatures":["S2","S9"],"fix":"f","count":999},
    {"name":"Big","description":"d","signatures":["S1","S2"],"fix":"f"},
    {"name":"Empty","signatures":["S7"]}]}`;
  const result = taxonomy(answer, signatures, ["S1", "S2"]);
  assert.deepEqual(
    result.groups.map((g) => [g.name, g.signatures, g.count]),
    [
      ["Big", ["S1"], 10],
      ["Small", ["S2"], 3],
    ],
  );
  assert.deepEqual(result.unclassified, []);
  assert.throws(() => taxonomy("no json here", signatures, ["S1"]), /JSON/);
});

test("a report previews for free, runs one worker pass, and advances its window", async () => {
  const store = new Store(":memory:");
  history(store);
  store.setting("agent-rules", {
    delegate: { enabled: false, workers: [haiku] },
  });
  const controller = new Controller(store, {});
  controller.providers = providers;
  const calls = [];
  let reply = async () => ({
    text: '{"groups":[{"name":"Tests fail","description":"npm test fails","signatures":["S1"],"fix":"Run tests first"}]}',
    usage: { input: 900, output: 80 },
  });
  controller.workers = { claude: (job) => (calls.push(job), reply(job)) };
  const reports = controller.failureReports;
  assert.equal(reports.summary().due, true);

  const draft = reports.start();
  assert.equal(draft.status, "mining");
  assert.throws(() => reports.start(), /already/);
  await reports.active;
  const ready = reports.row(draft.id);
  assert.equal(ready.status, "ready");
  assert.equal(calls.length, 0, "the preview makes no model call");
  assert.ok(ready.preview.material.tokens > 0);

  // A worker out of usage leaves the preview to run again.
  reply = async () => {
    throw new WorkerUnavailable("Claude reported a usage boundary");
  };
  reports.run(draft.id);
  await reports.active;
  assert.equal(reports.row(draft.id).status, "failed");
  assert.match(reports.row(draft.id).error, /usage boundary/);
  assert.equal(reports.nextWindow(), 0);

  reply = async () => ({
    text: '{"groups":[{"name":"Tests fail","description":"npm test fails","signatures":["S1"],"fix":"Run tests first"}]}',
    usage: { input: 900, output: 80 },
  });
  reports.run(draft.id);
  await reports.active;
  const done = reports.row(draft.id);
  assert.equal(done.status, "done");
  assert.equal(calls.at(-1).mode, "inline");
  assert.equal(calls.at(-1).model, "haiku");
  assert.equal(done.result.groups[0].count, ready.preview.signatures[0].count);
  assert.equal(reports.summary().due, false);
  assert.equal(reports.nextWindow(), done.windowTo);
  assert.equal(reports.list().reports[0].groups, 1);
  await controller.close?.();
  store.close();
});

test("a report needs a configured worker before it runs", async () => {
  const store = new Store(":memory:");
  history(store);
  const controller = new Controller(store, {});
  controller.providers = providers;
  const draft = controller.failureReports.start();
  await controller.failureReports.active;
  assert.throws(() => controller.failureReports.run(draft.id), /Agent rules/);
  await controller.close?.();
  store.close();
});
