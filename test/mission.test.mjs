import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHarness } from "../src/server.mjs";
import { git } from "../src/core/repository.mjs";
import { missionList, watchChip, nowLine } from "../src/ui/mission.mjs";

test("mission groups and ranks chats, counting overlapping filters once per chat", () => {
  const updated_at = new Date().toISOString();
  const chats = [
    "idle",
    "failed",
    "running",
    "needs-approval",
    "idle",
    "idle",
  ].map((status, id) => ({ status, id, updated_at, project_id: "scratch" }));
  chats[2].watching = true;
  chats[4].updated_at = "2020-01-01";
  chats[5].archived_at = updated_at;
  const extras = { 0: { worktree: { ahead: 1 } } };
  const list = (opts) =>
    missionList(chats, extras, [{ id: "scratch", scratch: true }], opts);
  const group = list().groups[0];
  assert.equal(group.name, "No folder");
  assert.deepEqual(
    group.chats.map((c) => c.chat.id),
    [3, 2, 0, 1],
  );
  assert.deepEqual(list().counts, {
    running: 1,
    watching: 1,
    "needs-you": 1,
    unlanded: 1,
    failed: 1,
  });
  assert.equal(
    list({ filters: ["running", "watching"] }).groups[0].chats.length,
    1,
  );
  assert.equal(list({ older: true }).groups[0].chats.length, 5);
  assert.equal(list({ project: "other" }).groups.length, 0);
  assert.equal(
    watchChip({ kind: "ci", commit: "123456789", status: "success" }),
    "CI 1234567 ✓",
  );
  assert.equal(
    nowLine(
      {
        owner_pause: true,
        sessions: {
          claude: {
            goal: { status: "owner", ownerPause: { statement: "Sign in" } },
          },
        },
      },
      {},
    ),
    "Sign in",
  );
});

test("mission endpoint scopes work, watches, questions and Git commits", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "mission-"));
  const app = await createHarness({ dataDir, port: 0, startProviders: false });
  try {
    const { store } = app;
    const project = store.addProject("Fixture", dataDir);
    const make = (title) =>
      store.createConversation({ projectId: project.id, title }).id;
    const active = make("Active"),
      old = make("Old"),
      branch = make("Branch");
    const run = store.createRun({
      actionId: "action",
      conversationId: active,
      provider: "codex",
      model: "fixture",
      text: "Hello\nMore",
    });
    store.appendEvent(active, run.id, "work", {
      kind: "tool",
      provider: "codex",
      method: "item/started",
      item: {
        id: "a",
        type: "commandExecution",
        command: "npm test",
        status: "inProgress",
      },
    });
    store.addApproval(active, run.id, "codex", {
      kind: "question",
      questions: [{ question: "Which option?" }],
    });
    store.watchStore.save({
      id: "watch",
      chatId: active,
      kind: "ci",
      status: "pending",
      continuation: "private",
    });
    store.watchStore.save({
      id: "past",
      chatId: active,
      kind: "ci",
      status: "success",
      resultAt: "2020-01-01",
    });
    await git(dataDir, ["init", "-b", "main"]);
    const commit = () =>
      git(dataDir, [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.org",
        "commit",
        "--allow-empty",
        "-m",
        "test",
      ]);
    await commit();
    await git(dataDir, ["checkout", "-b", "topic"]);
    await commit();
    store.updateConversation(branch, {
      worktree: { path: dataDir, branch: "topic", base: "main" },
    });
    store.db
      .prepare(
        "UPDATE conversations SET updated_at='2020-01-01' WHERE id IN (?,?)",
      )
      .run(branch, old);
    const url = app.runtime.origin + "/api/mission";
    const get = async (suffix) => {
      const response = await fetch(url + suffix);
      assert.equal(response.status, 200);
      return (await response.json()).chats;
    };
    const chats = await get("");
    assert.match(chats[active].run.step, /npm test/);
    assert.equal(chats[active].request, "Hello");
    assert.equal(chats[active].approvals[0].title, "Which option?");
    assert.equal(chats[active].run.id, run.id);
    assert.deepEqual(
      chats[active].watches.map((w) => w.id),
      ["watch"],
    );
    assert.equal(chats[active].watches[0].continuation, undefined);
    assert.equal(chats[branch].worktree.ahead, 1);
    assert.equal(chats[old], undefined);
    await git(dataDir, ["branch", "-f", "main", "HEAD"]);
    store.appendEvent(branch, null, "work", {
      kind: "land-result",
      result: { landed: true },
    });
    const expanded = await get("?older=1");
    assert.equal(expanded[branch].worktree.ahead, 0);
    assert.ok(expanded[branch].worktree.landedAt);
    assert.ok(expanded[old]);
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
