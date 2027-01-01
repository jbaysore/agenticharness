import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/core/store.mjs";
import { Controller } from "../src/core/controller.mjs";
import { GOAL_INSTRUCTIONS, GOAL_QUESTION_TIMEOUT } from "../src/core/modes.mjs";
import { hostTools, hostToolsKey } from "../src/core/host-tools.mjs";
import { WATCH_INSTRUCTIONS, watchTools } from "../src/core/watch-tools.mjs";

test("background instructions explain the supported watches and the unregistered-work limit", () => {
  assert.match(WATCH_INSTRUCTIONS, /watch_github_ci/);
  assert.match(WATCH_INSTRUCTIONS, /watch_pull_request/);
  assert.match(WATCH_INSTRUCTIONS, /watch_command/);
  assert.match(WATCH_INSTRUCTIONS, /watch_file/);
  assert.match(WATCH_INSTRUCTIONS, /native background task, notification flag/);
  assert.match(
    WATCH_INSTRUCTIONS,
    /keep the turn active and explicitly wait or poll with supported tools/,
  );
  assert.match(WATCH_INSTRUCTIONS, /Never end a turn promising to pick up non-CI results/);
  assert.match(WATCH_INSTRUCTIONS, /job is unmonitored.*requires an explicit resume/);
  assert.match(
    WATCH_INSTRUCTIONS,
    /Only promise automatic follow-up after.*successfully armed with yield_to_watch/,
  );
  assert.match(
    watchTools.find((tool) => tool.name === "cancel_watch").description,
    /process id and operating-system start time still match/,
  );
  assert.match(WATCH_INSTRUCTIONS, /never rerun a command only because monitoring failed/);
  assert.match(
    WATCH_INSTRUCTIONS,
    /register watch_github_ci for the exact pushed commit SHA or the PR before ending the turn/,
  );
  assert.match(WATCH_INSTRUCTIONS, /Never end a turn by telling the owner to wait for CI/);
  assert.match(GOAL_INSTRUCTIONS, /active Goal is not a completion watcher/);
  assert.match(GOAL_INSTRUCTIONS, /Do not use pause_for_owner for.*to wait only on CI or a background process/);
  assert.match(GOAL_INSTRUCTIONS, /Never ask the owner for an action or a decision in plain text/);
  assert.match(GOAL_INSTRUCTIONS, /call pause_for_owner instead of yield_to_watch/);
  assert.match(GOAL_INSTRUCTIONS, /exact command, URL, or steps/);
  assert.match(GOAL_INSTRUCTIONS, /file, runbook, or earlier message/);
});

for (const provider of ["codex", "claude", "cursor", "openrouter"])
  for (const mode of [
    "default", "ask", "plan",
    ...(["codex", "claude"].includes(provider) ? ["goal"] : []),
  ])
    test(`${provider}/${mode}: fresh and resumed chats receive the background monitoring limits`, async () => {
      const store = new Store(":memory:"),
        controller = new Controller(store, {}),
        contexts = [];
      controller.providers = [
        { id: provider, models: [{ id: "fixture", efforts: [] }] },
      ];
      const chat = store.createConversation({
        projectId: store.addProject("Monitoring fixture", process.cwd(), {
          scratch: true,
        }).id,
        provider,
        mode,
        title: "Monitoring limits",
      });
      controller.runners[provider] = async (ctx) => {
        contexts.push(ctx);
        ctx.saveSession({ id: "monitoring-native", tools: hostToolsKey });
        ctx.promptAccepted();
        if (mode === "goal") ctx.goalState("paused");
        return { status: "completed" };
      };
      const send = async (resumed) => {
        controller.send(chat.id, {
          actionId: `monitoring-${provider}-${mode}-${resumed}`,
          text: "Inspect the study results",
          provider,
          model: "fixture",
          ...(resumed && mode === "goal" && { resumeGoal: true }),
        });
        await controller.active.get(chat.id).task;
      };
      try {
        await send(false);
        // Simulate upgrading an existing native session from the older policy.
        const sessions = store.conversation(chat.id).sessions;
        store.updateConversation(chat.id, {
          sessions: {
            ...sessions,
            [provider]: { ...sessions[provider], promptHash: "older-background-policy" },
          },
        });
        await send(true);
        assert.equal(contexts.length, 2);
        assert.equal(contexts[1].session.id, "monitoring-native");
        for (const ctx of contexts) {
          assert.ok(ctx.instructions.includes(WATCH_INSTRUCTIONS));
          assert.equal(ctx.instructions.includes(GOAL_INSTRUCTIONS), mode === "goal");
        }
        if (mode === "goal") assert.equal(contexts[1].resumeGoal, true);
      } finally {
        await controller.close();
        store.close();
      }
    });

test("an approval can be answered synchronously and retries never answer twice", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  const p = store.addProject("fixture", "C:\\fixture"),
    chat = store.createConversation({ projectId: p.id });
  const run = store.createRun({
    conversationId: chat.id,
    actionId: "approval-race-check",
    provider: "codex",
    model: "test",
    text: "fixture",
  });
  let id;
  controller.on("event", (e) => {
    if (e.type === "approval") {
      id = e.payload.id;
      controller.answer(id, { allow: true });
    }
  });
  const answer = await controller.waitApproval(
    run,
    { kind: "permission" },
    new AbortController().signal,
  );
  assert.equal(answer.allow, true);
  assert.equal(controller.answer(id, { allow: false }).response.allow, true);
  assert.equal(controller.approvalWaiters.size, 0);
  store.close();
});

test("a chat starting beside another in the same folder is told about it; an unrelated project is not", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  const seen = {},
    finish = {},
    events = [];
  controller.runners.codex = async (ctx) => {
    seen[ctx.chat.id] = ctx;
    await new Promise((resolve) => (finish[ctx.chat.id] = resolve));
    return { status: "completed" };
  };
  controller.on("event", (e) => events.push(e));
  const chat = (name, path) =>
    store.createConversation({
      projectId: store.addProject(name, path).id,
      title: name,
    });
  const first = chat("First", "C:\\harness-fixture\\shared"),
    second = chat("Second", "C:\\harness-fixture\\shared\\packages\\app"),
    third = chat("Third", "C:\\harness-fixture\\elsewhere");
  const start = async (target, text) => {
    controller.send(target.id, {
      actionId: "workspace-notice-" + target.title,
      text,
      provider: "codex",
      model: "m",
    });
    while (!seen[target.id]) await new Promise((r) => setTimeout(r, 5));
    return seen[target.id];
  };
  const alone = await start(first, "Refactor the parser"),
    beside = await start(second, "Add a regression test"),
    apart = await start(third, "Something unrelated");
  assert.equal(alone.handoff, "");
  assert.equal(apart.handoff, "");
  assert.equal(beside.handoff, "");
  assert.match(beside.addendum, /another chat is working in this repository/);
  assert.match(beside.addendum, /"First" \(codex.*Refactor the parser/);
  assert.match(beside.addendum, /never with git add -A/);
  assert.match(
    beside.instructions,
    /call workspace_activity before you commit/,
  );
  assert.equal(store.messages(second.id)[0].content, "Add a regression test");
  const notices = events.filter((e) => e.payload.kind === "workspace-notice");
  assert.deepEqual(
    notices.map((e) => e.conversationId),
    [second.id],
  );
  // The chat that started first learns of its neighbour when it asks.
  const peers = await alone.history("workspace_activity", {});
  assert.deepEqual(
    peers.map((p) => p.title),
    ["Second"],
  );
  assert.deepEqual(await apart.history("workspace_activity", {}), []);
  for (const done of Object.values(finish)) done();
  await controller.close();
  assert.equal(controller.active.size, 0);
  assert.deepEqual(await alone.history("workspace_activity", {}), []);
  store.close();
});

for (const provider of ["codex", "claude", "cursor"])
  test(`${provider}: retired Project Log never enters instructions or context`, async () => {
    const store = new Store(":memory:"),
      controller = new Controller(store, {}),
      project = store.addProject("fixture", `C:\\project-log-${provider}`),
      chat = store.createConversation({
        projectId: project.id,
        provider,
        title: `Project Log ${provider}`,
      }),
      contexts = [];
    controller.providers = [
      { id: provider, models: [{ id: "test", efforts: [] }] },
    ];
    controller.runners[provider] = async (ctx) => {
      contexts.push(ctx);
      ctx.saveSession({ id: `session-${provider}` });
      return { status: "completed" };
    };
    store.db
      .prepare(
        "INSERT INTO notes(id,project_id,conversation_id,content,evidence,created_at) VALUES(?,?,?,?,?,?)",
      )
      .run(
        "legacy-decision",
        project.id,
        chat.id,
        "Private legacy SQLite FTS decision",
        '["harness://conversation/project-log-decision"]',
        store.now(),
      );

    const send = async (actionId, text) => {
      controller.send(chat.id, {
        actionId,
        text,
        provider,
        model: "test",
      });
      await controller.active.get(chat.id).task;
      return contexts.at(-1);
    };
    const relevant = await send(
        `project-log-relevant-${provider}`,
        "Implement SQLite FTS search for this project.",
      ),
      unrelated = await send(
        `project-log-unrelated-${provider}`,
        "Write a haiku about ocean tides.",
      );
    for (const ctx of [relevant, unrelated]) {
      assert.doesNotMatch(
        ctx.addendum,
        /Relevant Project Log entries|Private legacy SQLite FTS decision|project-log-decision/,
      );
      assert.doesNotMatch(
        ctx.instructions,
        /project_notes|project_note_read|Project Log:/,
      );
    }
    await controller.close();
    store.close();
  });

test("cancelling pending approval expires it and unblocks the provider", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {}),
    abort = new AbortController();
  const p = store.addProject("fixture", "C:\\fixture"),
    chat = store.createConversation({ projectId: p.id });
  const run = store.createRun({
    conversationId: chat.id,
    actionId: "cancel-approval-check",
    provider: "claude",
    model: "test",
    text: "fixture",
  });
  const response = controller.waitApproval(
      run,
      { kind: "permission" },
      abort.signal,
    ),
    id = store.pendingApprovals(chat.id)[0].id;
  abort.abort();
  assert.equal((await response).allow, false);
  assert.throws(() => controller.answer(id, { allow: true }), /expired/);
  store.close();
});

test("the chat's permission mode reaches the agent, and override answers permissions but not questions", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  const chat = store.createConversation({
    projectId: store.addProject("fixture", "C:\permissions-fixture").id,
  });
  assert.equal(chat.permissions, "auto");
  assert.throws(
    () =>
      controller.send(chat.id, {
        actionId: "permissions-invalid-check",
        text: "hi",
        provider: "codex",
        model: "m",
        permissions: "yolo",
      }),
    /auto-review, manual review or override/,
  );
  const events = [];
  controller.on("event", (e) => {
    events.push(e);
    if (e.type === "approval")
      controller.answer(e.payload.id, { allow: false });
  });
  const turn = async (actionId, permissions) => {
    let seen;
    controller.runners.codex = async (ctx) => {
      seen = {
        permissions: ctx.permissions,
        permission: await ctx.approve({ kind: "permission", title: "rm x" }),
        question: await ctx.approve({ kind: "question", title: "Which?" }),
      };
      return { status: "completed" };
    };
    controller.send(chat.id, {
      actionId,
      text: "Clean up",
      provider: "codex",
      model: "m",
      permissions,
    });
    await controller.active.get(chat.id).task;
    return seen;
  };
  const override = await turn("permissions-override-check", "override");
  assert.equal(override.permissions, "override");
  assert.equal(override.permission.allow, true);
  assert.equal(override.question.allow, false);
  assert.equal(store.conversation(chat.id).permissions, "override");
  assert.ok(
    events.some(
      (e) =>
        e.payload.kind === "auto-approved" && /rm x/.test(e.payload.item.title),
    ),
  );
  // A turn without a mode keeps the chat's last one.
  assert.equal((await turn("permissions-kept-check")).permissions, "override");
  const manual = await turn("permissions-manual-check", "manual");
  assert.equal(manual.permission.allow, false);
  assert.equal(store.conversation(chat.id).permissions, "manual");
  store.close();
});

const waitFor = async (condition) => {
  const deadline = Date.now() + 3000;
  while (!condition()) {
    assert.ok(
      Date.now() < deadline,
      "Timed out waiting for the simulated agent",
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

for (const provider of ["codex", "claude", "cursor"])
  test(`${provider}: permission changes resume the same active run and session with the latest mode`, async () => {
    const store = new Store(":memory:"),
      controller = new Controller(store, {}),
      project = store.addProject("fixture", "C:\\permissions-fixture"),
      chat = store.createConversation({ projectId: project.id, provider }),
      other = store.createConversation({ projectId: project.id }),
      contexts = [],
      answers = [];
    controller.providers = [
      { id: provider, models: [{ id: "m", efforts: [] }] },
      {
        id: "codex",
        connected: true,
        models: [{ id: "m", efforts: [], isDefault: true }],
      },
    ];
    // Exercise a completed managerial review, rather than a failed review.
    if (provider === "codex") controller.providers.shift();
    controller.workers.codex = async () => ({
      text: JSON.stringify({
        decision: "ask",
        reason: "Confirm the requested scope.",
      }),
    });
    controller.runners[provider] = async (ctx) => {
      contexts.push(ctx);
      ctx.saveSession({ id: "same-native-session" });
      ctx.emit("text", {
        nativeId: "message-" + contexts.length,
        text: "Progress",
      });
      answers.push(
        await ctx.approve({
          kind: "permission",
          title: "Change a file",
          details: { command: "change-file" },
        }),
      );
      if (ctx.signal.aborted) return { status: "cancelled" };
      answers.push(
        await ctx.approve({ kind: "question", title: "Which file?" }),
      );
      return { status: ctx.signal.aborted ? "cancelled" : "completed" };
    };
    try {
      const run = controller.send(chat.id, {
          actionId: "live-permissions-" + provider,
          text: "Update a file",
          provider,
          model: "m",
        }),
        task = controller.active.get(chat.id).task;
      await waitFor(() => store.pendingApprovals(chat.id).length === 1);
      const expired = store.pendingApprovals(chat.id)[0].id;
      assert.equal(contexts[0].permissions, "auto");
      assert.throws(
        () => controller.setPermissions(chat.id, "bad"),
        /Choose auto-review/,
      );
      assert.equal(contexts[0].signal.aborted, false);
      controller.setPermissions(chat.id, "manual");
      // A second choice during the pause wins without starting an obsolete mode.
      controller.setPermissions(chat.id, "override");
      await waitFor(
        () =>
          contexts.length === 2 && store.pendingApprovals(chat.id).length === 1,
      );
      const question = store.pendingApprovals(chat.id)[0];
      assert.equal(contexts[0].signal.aborted, true);
      assert.equal(contexts[1].permissions, "override");
      assert.equal(contexts[1].session.id, "same-native-session");
      assert.match(contexts[1].text, /Do not repeat completed actions/);
      assert.match(contexts[1].text, /Original request:\nUpdate a file/);
      assert.equal(question.request.kind, "question");
      assert.deepEqual(
        answers.map((a) => a.allow),
        [false, true],
      );
      assert.equal(store.approval(expired).status, "expired");
      assert.throws(
        () => controller.answer(expired, { allow: true }),
        /expired/,
      );
      assert.equal(store.activeRun(chat.id).id, run.id);
      assert.equal(store.run(run.id).ended_at, null);
      assert.equal(store.conversation(other.id).permissions, "auto");
      assert.equal(
        store.messages(chat.id).filter((m) => m.role === "user").length,
        1,
      );

      controller.setPermissions(chat.id, "auto");
      await waitFor(
        () =>
          contexts.length === 3 && store.pendingApprovals(chat.id).length === 1,
      );
      assert.equal(contexts[2].permissions, "auto");
      assert.equal(contexts[2].session.id, "same-native-session");
      assert.equal(
        (
          await contexts[1].approve({
            kind: "permission",
            title: "Late request",
          })
        ).allow,
        false,
      );
      assert.equal(
        store.pendingApprovals(chat.id)[0].request.kind,
        "permission",
      );
      // Selecting the same mode does not interrupt the agent again.
      controller.setPermissions(chat.id, "auto");
      assert.equal(contexts[2].signal.aborted, false);
      controller.answer(store.pendingApprovals(chat.id)[0].id, { allow: true });
      await waitFor(() => store.pendingApprovals(chat.id).length === 1);
      controller.answer(store.pendingApprovals(chat.id)[0].id, { allow: true });
      await task;
      assert.equal(store.run(run.id).status, "completed");
      assert.equal(controller.active.size, 0);
      assert.equal(controller.approvalWaiters.size, 0);
      const endings = store
        .events()
        .filter(
          (e) =>
            e.type === "run" &&
            ["completed", "cancelled", "failed"].includes(e.payload.status),
        );
      assert.deepEqual(
        endings.map((e) => e.payload.status),
        ["completed"],
      );
    } finally {
      await controller.close();
      store.close();
    }
  });

for (const stop of ["cancel", "close"])
  test(`${stop} during a permission change prevents automatic continuation`, async () => {
    const store = new Store(":memory:"),
      controller = new Controller(store, {}),
      chat = store.createConversation({
        projectId: store.addProject("fixture", "C:\\permissions-stop-fixture")
          .id,
        permissions: "manual",
      });
    let starts = 0;
    controller.providers = [
      { id: "codex", models: [{ id: "m", efforts: [] }] },
    ];
    controller.runners.codex = async (ctx) => {
      starts++;
      await ctx.approve({ kind: "permission", title: "Wait for approval" });
      return { status: "cancelled" };
    };
    try {
      const run = controller.send(chat.id, {
          actionId: "permissions-stop-" + stop,
          text: "Do some work",
          provider: "codex",
          model: "m",
        }),
        task = controller.active.get(chat.id).task;
      await waitFor(() => store.pendingApprovals(chat.id).length === 1);
      controller.setPermissions(chat.id, "override");
      if (stop === "cancel") controller.cancel(chat.id);
      else await controller.close();
      await task;
      assert.equal(starts, 1);
      assert.equal(store.run(run.id).status, "cancelled");
      assert.equal(controller.active.size, 0);
    } finally {
      await controller.close();
      store.close();
    }
  });

test("a follow-up queues until the turn ends, and /steer redirects that turn", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  const { createSkill } = await import("../src/core/skills.mjs");
  createSkill(store, {
    name: "Review notes",
    instructions: "Write the decision down.",
  });
  const project = store.addProject("fixture", "C:\\queue-steer"),
    chat = store.createConversation({
      projectId: project.id,
      provider: "codex",
      model: "m",
    });
  const steered = [];
  let holds = 0,
    release;
  controller.runners.codex = async (ctx) => {
    holds += 1;
    ctx.attachSteer?.((item) => steered.push(item.text));
    if (holds === 1)
      await new Promise((resolve) => {
        release = resolve;
      });
    return { status: "completed" };
  };
  try {
    controller.send(chat.id, {
      actionId: "queue-steer-first-message",
      text: "Do the first thing",
      provider: "codex",
      model: "m",
    });
    while (!release) await new Promise((r) => setTimeout(r, 5));
    const queued = controller.send(chat.id, {
      actionId: "queue-steer-second-message",
      text: "Then do the second thing",
      provider: "codex",
      model: "m",
    });
    assert.equal(queued.queued, true);
    assert.equal(queued.text, "Then do the second thing");
    assert.equal(
      controller.send(chat.id, {
        actionId: "queue-steer-second-message",
        text: "Then do the second thing",
        provider: "codex",
        model: "m",
      }).duplicate,
      true,
    );
    const explicit = controller.send(chat.id, {
      actionId: "queue-steer-explicit-queue",
      text: "/queue /ask Look only",
      provider: "codex",
      model: "m",
    });
    assert.equal(explicit.text, "Look only");
    assert.equal(explicit.mode, "ask");
    assert.equal(store.conversation(chat.id).mode, "default");
    controller.removeQueued(chat.id, explicit.id);
    assert.equal(store.queuedInputs(chat.id).length, 1);
    const redirected = controller.send(chat.id, {
      actionId: "queue-steer-redirect-now",
      text: "/steer /review-notes Focus on the parser",
      provider: "codex",
      model: "m",
    });
    assert.equal(redirected.steered, true);
    assert.equal(steered.length, 1);
    assert.match(steered[0], /Focus on the parser/);
    assert.match(steered[0], /Skill: Review notes/);
    assert.equal(
      store
        .messages(chat.id)
        .filter((message) => message.role === "user")
        .at(-1).content,
      "/review-notes Focus on the parser",
    );
    assert.equal(
      controller.send(chat.id, {
        actionId: "queue-steer-redirect-now",
        text: "/steer Again",
        provider: "codex",
        model: "m",
      }).duplicate,
      true,
    );
    assert.equal(steered.length, 1);
    const firstTask = controller.active.get(chat.id).task;
    release();
    await firstTask;
    const second = controller.active.get(chat.id);
    assert.equal(
      store
        .messages(chat.id)
        .find((message) => message.run_id === second.run.id).content,
      "Then do the second thing",
    );
    await second.task;
    assert.equal(store.queuedInputs(chat.id).length, 0);
    const idle = controller.send(chat.id, {
      actionId: "queue-steer-idle-steer",
      text: "/steer Just send this",
      provider: "codex",
      model: "m",
    });
    assert.notEqual(idle.queued, true);
    assert.notEqual(idle.steered, true);
    await controller.active.get(chat.id).task;
    assert.equal(
      store.messages(chat.id).find((message) => message.run_id === idle.id)
        .content,
      "Just send this",
    );
    assert.throws(
      () =>
        controller.send(chat.id, {
          actionId: "queue-steer-empty-command",
          text: "/queue",
          provider: "codex",
          model: "m",
        }),
      /Enter a message/,
    );
  } finally {
    await controller.close();
    store.close();
  }
});

test("a saved queue waits through a restart until the next submit, oldest first", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  const chat = store.createConversation({
    projectId: store.addProject("fixture", "C:\\queue-restart").id,
    provider: "codex",
    model: "m",
  });
  store.enqueueInput({
    conversationId: chat.id,
    actionId: "saved-queue-older-message",
    text: "Older",
    provider: "codex",
    model: "m",
    permissions: "auto",
    mode: "default",
  });
  assert.equal(controller.active.size, 0);
  const seen = [];
  controller.runners.codex = async (ctx) => {
    seen.push(ctx.text);
    return { status: "completed" };
  };
  try {
    const queued = controller.send(chat.id, {
      actionId: "saved-queue-newer-message",
      text: "Newer",
      provider: "codex",
      model: "m",
    });
    assert.equal(queued.queued, true);
    assert.equal(queued.text, "Newer");
    const deadline = Date.now() + 2000;
    while (seen.length < 2 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(seen, ["Older", "Newer"]);
  } finally {
    await controller.close();
    store.close();
  }
});

const question = (text) => ({
  kind: "question",
  title: text,
  questions: [{ id: "q", question: text, options: [{ label: "Yes" }] }],
});

test("goal decides permissions and plans without a card and does not leave goal", async () => {
  const root = await mkdtemp(join(tmpdir(), "harness-goal-")),
    store = new Store(":memory:"),
    controller = new Controller(store, {}),
    events = [];
  controller.providers = [
    {
      id: "codex",
      name: "Codex",
      connected: true,
      models: [{ id: "m", name: "M", isDefault: true, efforts: [] }],
    },
  ];
  controller.workers.codex = async () => ({
    text: JSON.stringify({
      decision: "ask",
      reason: "This would publish the release.",
    }),
  });
  controller.on("event", (e) => events.push(e));
  const chat = store.createConversation({
    projectId: store.addProject("fixture", root).id,
  });
  let seen;
  const turn = (actionId, permissions, run) => {
    controller.runners.codex = run;
    controller.send(chat.id, {
      actionId,
      text: "Ship the parser",
      provider: "codex",
      model: "m",
      permissions,
      mode: "goal",
    });
    return controller.active.get(chat.id).task;
  };
  try {
    await turn("goal-manual-check", "manual", async (ctx) => {
      seen = {
        instructions: ctx.instructions,
        tools: ctx.tools.map((tool) => tool.name),
        permission: await ctx.approve({
          kind: "permission",
          title: "git push",
          details: { command: "git push" },
        }),
        plan: await ctx.approve({
          kind: "plan",
          title: "Review the plan",
          plan: "Ship it",
        }),
        mode: await ctx.history("suggest_mode", {
          mode: "plan",
          reason: "Plan first",
        }),
      };
      return { status: "completed" };
    });
    assert.equal(seen.permission.allow, false);
    assert.match(seen.permission.reason, /publish the release/);
    assert.match(seen.permission.reason, /Goal mode declined this/);
    assert.equal(seen.plan.allow, true);
    assert.equal(seen.mode.changed, false);
    assert.match(seen.mode.reason, /stays on until the objective is met/);
    // Offered in every mode, and refused in Goal (above).
    assert.equal(seen.tools.includes("suggest_mode"), true);
    assert.match(seen.instructions, /stay in Goal until the objective is met/);
    assert.doesNotMatch(seen.instructions, /You may call suggest_mode/);
    assert.equal(store.conversation(chat.id).mode, "goal");
    assert.equal(store.conversation(chat.id).permissions, "manual");
    assert.equal(store.pendingApprovals(chat.id).length, 0);
    assert.ok(events.some((e) => e.payload.kind === "goal-declined"));

    let reviewed = 0;
    controller.workers.codex = async () => {
      reviewed++;
      return { text: "{}" };
    };
    await turn("goal-override-check", "override", async (ctx) => {
      seen = await ctx.approve({
        kind: "permission",
        title: "git push",
        details: { command: "git push" },
      });
      return { status: "completed" };
    });
    assert.equal(seen.allow, true);
    assert.equal(reviewed, 0);
    assert.equal(store.conversation(chat.id).mode, "goal");
    assert.equal(store.pendingApprovals(chat.id).length, 0);
  } finally {
    await controller.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a goal question waits briefly, then the agent chooses, and repeats do not wait", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.goalQuestionTimeoutMs = 40;
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  const chat = store.createConversation({
    projectId: store.addProject("fixture", "C:\\goal-questions").id,
    mode: "goal",
  });
  const results = [];
  controller.runners.codex = async (ctx) => {
    results.push(await ctx.approve(question("Which approach?")));
    results.push(await ctx.approve(question("Which approach?")));
    results.push(await ctx.approve(question("Which name?")));
    results.push(await ctx.approve(question("Which file?")));
    results.push(await ctx.approve(question("Which test?")));
    return { status: "completed" };
  };
  const events = [];
  controller.on("event", (e) => {
    if (e.type === "approval") events.push(e.payload);
  });
  try {
    controller.send(chat.id, {
      actionId: "goal-question-timeout",
      text: "Finish the parser",
      provider: "codex",
      model: "m",
    });
    await controller.active.get(chat.id).task;
    assert.equal(events.length, 3);
    assert.ok(events[0].request.deadline > Date.now() - 1000);
    for (const result of results) {
      assert.equal(result.timedOut, true);
      assert.equal(result.answers.q, GOAL_QUESTION_TIMEOUT);
    }
    assert.equal(store.pendingApprovals(chat.id).length, 0);
    assert.equal(store.conversation(chat.id).mode, "goal");
  } finally {
    await controller.close();
    store.close();
  }
});

test("questions outside goal keep no deadline and still accept a late answer", async () => {
  for (const mode of ["default", "ask", "plan"]) {
    const store = new Store(":memory:"),
      controller = new Controller(store, {});
    controller.goalQuestionTimeoutMs = 30;
    controller.providers = [
      { id: "codex", models: [{ id: "m", efforts: [] }] },
    ];
    const chat = store.createConversation({
      projectId: store.addProject("fixture", "C:\\question-wait").id,
      mode,
    });
    let outcome;
    controller.runners.codex = async (ctx) => {
      outcome = await ctx.approve(question("Which approach?"));
      return { status: "completed" };
    };
    try {
      controller.send(chat.id, {
        actionId: "question-waits-" + mode,
        text: "Choose how to proceed",
        provider: "codex",
        model: "m",
      });
      const deadline = Date.now() + 3000;
      while (!store.pendingApprovals(chat.id).length) {
        assert.ok(Date.now() < deadline);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      const pending = store.pendingApprovals(chat.id)[0];
      assert.equal(pending.request.deadline, undefined);
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(store.approval(pending.id).status, "pending");
      controller.answer(pending.id, {
        allow: true,
        answers: { q: "Keep it" },
      });
      await controller.active.get(chat.id).task;
      assert.equal(outcome.timedOut, undefined);
      assert.equal(outcome.answers.q, "Keep it");
      assert.equal(store.conversation(chat.id).mode, mode);
    } finally {
      await controller.close();
      store.close();
    }
  }
});

test("answering a goal question before the deadline uses that answer", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.goalQuestionTimeoutMs = 2000;
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  const chat = store.createConversation({
    projectId: store.addProject("fixture", "C:\\goal-answer").id,
    mode: "goal",
  });
  let outcome;
  controller.runners.codex = async (ctx) => {
    outcome = await ctx.approve(question("Which approach?"));
    return { status: "completed" };
  };
  try {
    controller.send(chat.id, {
      actionId: "goal-question-answer",
      text: "Finish the parser",
      provider: "codex",
      model: "m",
    });
    const deadline = Date.now() + 3000;
    while (!store.pendingApprovals(chat.id).length) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const pending = store.pendingApprovals(chat.id)[0];
    assert.ok(pending.request.deadline > Date.now());
    controller.answer(pending.id, {
      allow: true,
      answers: { q: "Keep the cache" },
    });
    await controller.active.get(chat.id).task;
    assert.equal(outcome.timedOut, undefined);
    assert.equal(outcome.answers.q, "Keep the cache");
    assert.equal(store.conversation(chat.id).mode, "goal");
  } finally {
    await controller.close();
    store.close();
  }
});

test("stopping a goal expires its open question", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.goalQuestionTimeoutMs = 5000;
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  const chat = store.createConversation({
    projectId: store.addProject("fixture", "C:\\goal-stop").id,
    mode: "goal",
  });
  let outcome;
  controller.runners.codex = async (ctx) => {
    outcome = await ctx.approve(question("Which approach?"));
    return { status: "completed" };
  };
  try {
    controller.send(chat.id, {
      actionId: "goal-question-stop",
      text: "Finish the parser",
      provider: "codex",
      model: "m",
    });
    const deadline = Date.now() + 3000;
    while (!store.pendingApprovals(chat.id).length) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    controller.cancel(chat.id);
    await controller.active.get(chat.id).task;
    assert.equal(outcome.allow, false);
    assert.equal(store.pendingApprovals(chat.id).length, 0);
  } finally {
    await controller.close();
    store.close();
  }
});

test("goal question timeouts survive a permission change in the same run", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.goalQuestionTimeoutMs = 40;
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  const chat = store.createConversation({
    projectId: store.addProject("fixture", "C:\\goal-restart").id,
    mode: "goal",
    permissions: "manual",
  });
  const results = [];
  let calls = 0;
  controller.runners.codex = async (ctx) => {
    calls++;
    if (calls === 1) {
      results.push(await ctx.approve(question("Which approach?")));
      results.push(await ctx.approve(question("Which name?")));
      return { status: "completed" };
    }
    results.push(await ctx.approve(question("Which approach?")));
    return { status: "completed" };
  };
  try {
    controller.send(chat.id, {
      actionId: "goal-question-restart",
      text: "Finish the parser",
      provider: "codex",
      model: "m",
    });
    const task = controller.active.get(chat.id).task;
    const deadline = Date.now() + 3000;
    while (results.length < 1) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    while (!store.pendingApprovals(chat.id).length) {
      assert.ok(Date.now() < deadline);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    controller.setPermissions(chat.id, "override");
    await task;
    assert.equal(results[0].timedOut, true);
    assert.equal(results[1].allow, false);
    assert.equal(results[2].timedOut, true);
    assert.equal(calls, 2);
    assert.equal(store.conversation(chat.id).mode, "goal");
    assert.equal(store.conversation(chat.id).permissions, "override");
  } finally {
    await controller.close();
    store.close();
  }
});

test("a mid-turn usage stop flags the chat until a later turn is working", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {}),
    project = store.addProject("fixture", "C:\\usage-flag"),
    chat = store.createConversation({
      projectId: project.id,
      provider: "codex",
    });
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  let mode = "lost";
  controller.runners.codex = async (ctx) => {
    if (mode === "prestart")
      throw new Error(
        "Included Codex usage is exhausted. Wait for the provider to restore it.",
      );
    if (mode === "goal") {
      ctx.goalState("usageLimited");
      return { status: "completed" };
    }
    if (mode === "paid") {
      ctx.emit("text", { nativeId: "paid", text: "Partial" });
      ctx.emit("work", {
        kind: "billing-stop",
        reason:
          "Paid Claude extra usage is enabled. Disable it before continuing.",
      });
      ctx.goalState("usageLimited");
      return {
        status: "failed",
        error:
          "Paid Claude extra usage is enabled. Disable it before continuing.",
      };
    }
    ctx.emit("text", { nativeId: mode, text: "Partial" });
    if (mode === "stop") {
      ctx.emit("work", {
        kind: "billing-stop",
        reason: "Included Codex quota is exhausted.",
      });
      return { status: "interrupted" };
    }
    if (mode === "lost") {
      ctx.emit("work", {
        kind: "billing-stop",
        reason: "Lost authoritative quota information",
      });
      return { status: "interrupted" };
    }
    if (mode === "cancel") {
      ctx.emit("text", { nativeId: "cancel", text: "Stopping" });
      ctx.emit("work", {
        kind: "billing-stop",
        reason: "Included Codex quota is exhausted.",
      });
      await new Promise((resolve) => {
        if (ctx.signal.aborted) resolve();
        else ctx.signal.addEventListener("abort", resolve, { once: true });
      });
      return { status: "cancelled" };
    }
    return { status: "completed" };
  };
  const turn = (actionId) => {
    const run = controller.send(chat.id, {
      actionId,
      text: "Continue the task",
      provider: "codex",
      model: "m",
    });
    return { run, task: controller.active.get(chat.id).task };
  };
  try {
    const lost = turn("usage-flag-lost-quota");
    await lost.task;
    assert.equal(store.run(lost.run.id).status, "interrupted");
    assert.equal(store.conversation(chat.id).usage_stopped_at, null);

    mode = "stop";
    const stopped = turn("usage-flag-mid-turn");
    await stopped.task;
    assert.equal(store.run(stopped.run.id).status, "failed");
    assert.equal(
      store.run(stopped.run.id).error,
      "Included Codex quota is exhausted.",
    );
    assert.ok(store.conversation(chat.id).usage_stopped_at);
    assert.equal(
      store.conversation(chat.id).usage_stopped_reason,
      "Included Codex quota is exhausted.",
    );

    mode = "prestart";
    const blocked = turn("usage-flag-prestart");
    await blocked.task;
    assert.equal(store.run(blocked.run.id).status, "failed");
    assert.ok(store.conversation(chat.id).usage_stopped_at);

    mode = "continue";
    const continued = turn("usage-flag-continue");
    await continued.task;
    assert.equal(store.run(continued.run.id).status, "completed");
    assert.equal(store.conversation(chat.id).usage_stopped_at, null);

    mode = "cancel";
    const cancelled = turn("usage-flag-user-stop");
    await waitFor(() =>
      store.messages(chat.id).some((m) => m.content === "Stopping"),
    );
    controller.cancel(chat.id);
    await cancelled.task;
    assert.equal(store.run(cancelled.run.id).status, "cancelled");
    assert.equal(store.conversation(chat.id).usage_stopped_at, null);

    mode = "goal";
    const limited = turn("usage-flag-goal-limit");
    await limited.task;
    assert.equal(store.run(limited.run.id).status, "failed");
    assert.match(
      store.conversation(chat.id).usage_stopped_reason,
      /usage limit has been reached/,
    );

    store.clearUsageStop(chat.id);
    mode = "paid";
    const paid = turn("usage-flag-paid-extra");
    await paid.task;
    assert.equal(store.run(paid.run.id).status, "failed");
    assert.match(store.run(paid.run.id).error, /extra usage/);
    assert.equal(store.conversation(chat.id).usage_stopped_at, null);
  } finally {
    await controller.close();
    store.close();
  }
});

test("a startup usage rejection flags the chat before any work", async () => {
  const reason =
    "Included Codex usage is exhausted. Wait for the provider to restore it.";
  for (const mode of ["default", "goal"]) {
    const store = new Store(":memory:"),
      controller = new Controller(store, {}),
      chat = store.createConversation({
        projectId: store.addProject("fixture", `C:\\usage-startup-${mode}`).id,
        provider: "codex",
        mode,
      });
    controller.providers = [
      { id: "codex", models: [{ id: "m", efforts: [] }] },
    ];
    controller.runners.codex = async () => {
      throw new Error(reason);
    };
    try {
      const run = controller.send(chat.id, {
        actionId: `usage-startup-throw-${mode}`,
        text: "Keep the saved objective",
        provider: "codex",
        model: "m",
      });
      await controller.active.get(chat.id).task;
      assert.equal(store.run(run.id).status, "failed");
      assert.equal(store.run(run.id).error, reason);
      const stopped = store.conversation(chat.id);
      assert.ok(stopped.usage_stopped_at);
      assert.equal(stopped.usage_stopped_reason, reason);
      assert.equal(stopped.usage_stopped_run_id, run.id);
      if (mode === "goal") {
        assert.equal(stopped.sessions.codex.goal.status, "usageLimited");
        assert.equal(
          stopped.sessions.codex.goal.objective,
          "Keep the saved objective",
        );
        assert.equal(stopped.sessions.codex.goal.runId, run.id);
      }
    } finally {
      await controller.close();
      store.close();
    }
  }
  const store = new Store(":memory:"),
    controller = new Controller(store, {}),
    chat = store.createConversation({
      projectId: store.addProject("fixture", "C:\\usage-startup-result").id,
      provider: "codex",
      mode: "goal",
    });
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  const responseError =
    "You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 6:15 PM.";
  controller.runners.codex = async () => ({
    status: "failed",
    error: responseError,
  });
  try {
    const run = controller.send(chat.id, {
      actionId: "usage-startup-result-goal",
      text: "Keep the returned objective",
      provider: "codex",
      model: "m",
    });
    await controller.active.get(chat.id).task;
    const stopped = store.conversation(chat.id);
    assert.equal(store.run(run.id).status, "failed");
    assert.equal(stopped.usage_stopped_reason, responseError);
    assert.equal(stopped.usage_stopped_run_id, run.id);
    assert.equal(stopped.sessions.codex.goal.status, "usageLimited");
    assert.equal(
      stopped.sessions.codex.goal.objective,
      "Keep the returned objective",
    );
  } finally {
    await controller.close();
    store.close();
  }
});

test("a replayed Goal usage limit does not turn a completed run into a usage failure", async (t) => {
  for (const billingStop of [false, true])
    await t.test(`current billing stop=${billingStop}`, async () => {
      const store = new Store(":memory:"),
        controller = new Controller(store, {}),
        chat = store.createConversation({
          projectId: store.addProject("Resumed goal", "C:\\resumed-goal").id,
          mode: "goal",
        });
      controller.providers = [
        { id: "codex", models: [{ id: "m", efforts: [] }] },
      ];
      store.setUsageStop(chat.id, "A provider usage limit has been reached.");
      controller.runners.codex = async (ctx) => {
        ctx.goalState("usageLimited");
        ctx.goalState("active");
        ctx.emit("nativeTurn", { id: "resumed-native-turn" });
        ctx.emit("text", { nativeId: "final", text: "Goal complete." });
        assert.equal(store.conversation(chat.id).usage_stopped_at, null);
        ctx.goalState("complete");
        if (billingStop)
          ctx.emit("work", {
            kind: "billing-stop",
            reason: "Included Codex quota is exhausted.",
          });
        return { status: "completed" };
      };
      try {
        const run = controller.send(chat.id, {
          actionId: "resumed-goal-usage-replay-" + billingStop,
          text: "Continue the previous goal",
          provider: "codex",
          model: "m",
        });
        await controller.active.get(chat.id).task;
        assert.equal(
          store.run(run.id).status,
          billingStop ? "failed" : "completed",
        );
        assert.equal(
          store.run(run.id).error,
          billingStop ? "Included Codex quota is exhausted." : null,
        );
        assert.equal(
          Boolean(store.conversation(chat.id).usage_stopped_at),
          billingStop,
        );
        assert.equal(
          store.conversation(chat.id).sessions.codex.goal.status,
          "complete",
        );
      } finally {
        await controller.close();
        store.close();
      }
    });
});

test("provider usage is re-read after a limit window resets", async (t) => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let refreshes = 0;
  controller.refreshProviders = async () => {
    refreshes++;
  };
  const now = Date.now();
  controller.providers = [
    {
      id: "claude",
      connected: true,
      usage: {
        windows: [
          { bucket: "session", usedPercent: 100, resetsAt: now + 60000 },
        ],
      },
    },
  ];
  controller.scheduleProviderRefresh(now);
  t.mock.timers.tick(64000);
  assert.equal(refreshes, 0);
  t.mock.timers.tick(2000);
  assert.equal(refreshes, 1);
  // Still exhausted past its reset: retry every minute.
  controller.scheduleProviderRefresh(now + 120000);
  t.mock.timers.tick(60000);
  assert.equal(refreshes, 2);
  controller.providers = [];
  controller.scheduleProviderRefresh(now);
  t.mock.timers.tick(10 * 60000);
  assert.equal(refreshes, 2);
  store.close();
});

test("every mode offers the same Harness tools to every provider", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {}),
    project = store.addProject("fixture", "C:\tools-fixture"),
    names = (ctx) => ctx.tools.map((tool) => tool.name);
  const seen = {};
  for (const provider of ["codex", "claude", "cursor", "openrouter"])
    controller.runners[provider] = async (ctx) => {
      seen[provider + "/" + ctx.mode] = names(ctx);
      return { status: "completed" };
    };
  controller.providers = ["codex", "claude", "cursor", "openrouter"].map(
    (id) => ({ id, models: [{ id: "m", efforts: [] }] }),
  );
  try {
    for (const provider of ["codex", "claude", "cursor", "openrouter"])
      for (const mode of ["default", "ask", "plan", "goal"]) {
        if (mode === "goal" && ["cursor", "openrouter"].includes(provider))
          continue;
        const chat = store.createConversation({
          projectId: project.id,
          provider,
          mode,
        });
        controller.send(chat.id, {
          actionId: "all-tools-" + provider + "-" + mode,
          text: "Look around",
          provider,
          model: "m",
        });
        await controller.active.get(chat.id).task;
      }
    const expected = hostTools.map((tool) => tool.name);
    assert.equal(Object.keys(seen).length, 14);
    for (const [key, offered] of Object.entries(seen))
      assert.deepEqual(offered, expected, key);
  } finally {
    await controller.close();
    store.close();
  }
});

test("a Codex thread started with fewer tools is replaced once, with a handoff", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {}),
    project = store.addProject("fixture", "C:\codex-tools-fixture"),
    chat = store.createConversation({
      projectId: project.id,
      provider: "codex",
    }),
    contexts = [];
  controller.providers = [{ id: "codex", models: [{ id: "m", efforts: [] }] }];
  controller.runners.codex = async (ctx) => {
    contexts.push(ctx);
    ctx.saveSession({ id: ctx.session?.id ?? "thread-" + contexts.length });
    return { status: "completed" };
  };
  const send = async (text) => {
    controller.send(chat.id, {
      actionId: "codex-tools-" + text,
      text,
      provider: "codex",
      model: "m",
    });
    await controller.active.get(chat.id).task;
  };
  try {
    await send("First");
    // A thread from before every tool was offered, as an Ask-mode start left it.
    store.updateConversation(chat.id, {
      sessions: { codex: { id: "ask-thread" } },
    });
    await send("Second");
    assert.equal(contexts[1].session, undefined);
    assert.match(contexts[1].handoff, /S/);
    assert.deepEqual(
      store.conversation(chat.id).sessions.codex.tools,
      hostToolsKey,
    );
    assert.equal(store.conversation(chat.id).sessions.codex.id, "thread-2");
    await send("Third");
    assert.equal(contexts[2].session.id, "thread-2");
    // An open Goal lives in its thread, so that thread is kept.
    store.updateConversation(chat.id, {
      sessions: { codex: { id: "goal-thread", goal: { status: "paused" } } },
    });
    await send("Fourth");
    assert.equal(contexts[3].session.id, "goal-thread");
  } finally {
    await controller.close();
    store.close();
  }
});

test("a usage stop can continue on another provider without replacing a Goal", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.providers = [
    { id: "codex", name: "Codex", models: [{ id: "m", efforts: [] }] },
    { id: "claude", name: "Claude Code", models: [{ id: "m", efforts: [] }] },
  ];
  const project = store.addProject("fixture", "C:\\usage-continue"),
    chat = store.createConversation({
      projectId: project.id,
      provider: "codex",
      model: "m",
      title: "Usage continuation",
    });
  const send = (extra) =>
    controller.prepareSend(chat.id, {
      text: "",
      provider: "claude",
      model: "m",
      continueAfterUsage: true,
      ...extra,
    });
  assert.throws(
    () => send({ actionId: "usage-continue-not-stopped" }),
    /not stopped because usage ran out/,
  );
  store.setUsageStop(chat.id, "Included Codex quota is exhausted.");
  assert.throws(
    () =>
      controller.prepareSend(chat.id, {
        actionId: "usage-continue-same-provider",
        text: "",
        provider: "codex",
        model: "m",
        continueAfterUsage: true,
      }),
    /different provider/,
  );
  const ask = send({ actionId: "usage-continue-ask", mode: "ask" });
  assert.match(ask.text, /Included usage ran out on Codex\./);
  assert.match(ask.text, /Stay in ask mode\./);
  assert.equal(ask.continueAfterUsage, true);
  assert.equal(ask.continuedGoalObjective, undefined);
  store.updateConversation(chat.id, { mode: "goal" });
  store.setGoalState(
    chat.id,
    "codex",
    "prior-run",
    "usageLimited",
    "Ship the parser",
  );
  store.addMessage({
    conversationId: chat.id,
    role: "assistant",
    provider: "codex",
    model: "m",
    content: "Started the parser.",
  });
  let seen;
  controller.runners.claude = async (ctx) => {
    seen = {
      text: ctx.text,
      goalObjective: ctx.goalObjective,
      handoff: ctx.handoff,
      stored: store.conversation(chat.id).sessions.claude.goal.objective,
    };
    ctx.emit("text", { nativeId: "continued", text: "On it." });
    return { status: "completed" };
  };
  try {
    const run = controller.send(chat.id, {
      actionId: "usage-continue-goal-run",
      text: "",
      provider: "claude",
      model: "m",
      mode: "goal",
      continueAfterUsage: true,
    });
    await controller.active.get(chat.id).task;
    assert.equal(store.run(run.id).status, "completed");
    assert.equal(store.conversation(chat.id).provider, "claude");
    assert.equal(store.conversation(chat.id).usage_stopped_at, null);
    assert.equal(seen.stored, "Ship the parser");
    assert.match(seen.text, /The goal is still:\nShip the parser/);
    assert.equal(seen.goalObjective, "Ship the parser");
    assert.match(seen.text, /do not repeat completed work/i);
    assert.match(seen.handoff, /Started the parser/);
    assert.equal(
      store.messages(chat.id).find((message) => message.role === "user").content,
      seen.text,
    );
  } finally {
    await controller.close();
    store.close();
  }
});

test("a paused Goal can move to another provider without a usage stop", async () => {
  const store = new Store(":memory:"), controller = new Controller(store, {});
  controller.providers = [
    { id: "codex", name: "Codex", models: [{ id: "m", efforts: [] }] },
    { id: "claude", name: "Claude Code", models: [{ id: "m", efforts: [] }] },
  ];
  const chat = store.createConversation({ projectId: store.addProject("move", process.cwd()).id, provider: "codex", model: "m", mode: "goal" });
  const prepare = (actionId, extra) =>
    controller.prepareSend(chat.id, { actionId, text: "", provider: "claude", model: "m", resumeGoalFrom: "codex", ...extra });
  try {
    assert.throws(() => prepare("move-goal-none-paused"), /no paused Goal to move/);
    store.setGoalState(chat.id, "codex", "prior-run", "paused", "Ship the parser");
    store.addMessage({ conversationId: chat.id, role: "assistant", provider: "codex", model: "m", content: "Started the parser." });
    assert.throws(() => prepare("move-goal-same-provider", { provider: "codex" }), /different provider/);
    assert.throws(() => prepare("move-goal-with-resume", { resumeGoal: true }), /not both/);
    assert.throws(() => prepare("move-goal-with-usage", { continueAfterUsage: true }), /not both/);
    let seen;
    controller.runners.claude = async (ctx) => {
      seen = { text: ctx.text, goalObjective: ctx.goalObjective, handoff: ctx.handoff,
        stored: store.conversation(chat.id).sessions.claude.goal.objective };
      return { status: "completed" };
    };
    const run = controller.send(chat.id, { actionId: "move-goal-to-claude-run", text: "", provider: "claude", model: "m", resumeGoalFrom: "codex" });
    await controller.active.get(chat.id).task;
    assert.equal(store.run(run.id).status, "completed", store.run(run.id).error);
    assert.equal(store.conversation(chat.id).provider, "claude");
    assert.equal(store.conversation(chat.id).mode, "goal");
    assert.equal(seen.stored, "Ship the parser");
    assert.equal(seen.goalObjective, "Ship the parser");
    assert.match(seen.text, /The paused goal moves from Codex to you\./);
    assert.match(seen.text, /The goal is still:\nShip the parser/);
    assert.match(seen.handoff, /Started the parser/);
  } finally { await controller.close(); store.close(); }
});

test("usage continuation retries retain the stopped provider and its original Goal", async () => {
  const store = new Store(':memory:'), controller = new Controller(store, {});
  controller.providers = ['codex', 'claude'].map(id => ({id, models: [{id: 'm', efforts: []}]}));
  const project = store.addProject('retry', process.cwd());
  const chat = store.createConversation({projectId: project.id, provider: 'claude', model: 'm'});
  try {
    store.updateConversation(chat.id, {mode: 'goal'});
    const run = store.createRun({conversationId: chat.id, actionId: 'original-usage-stop-run', provider: 'claude', model: 'm', text: 'Original goal'});
    store.setRun(run.id, 'failed', null, 'Claude usage exhausted');
    store.setGoalState(chat.id, 'claude', run.id, 'unknown', 'Original goal');
    store.setUsageStop(chat.id, 'Claude usage exhausted');
    store.updateConversation(chat.id, {provider: 'codex'});
    store.setGoalState(chat.id, 'codex', 'failed-transfer', 'unknown', 'Generic continuation');
    const prepared = controller.prepareSend(chat.id, {actionId: 'retry-usage-transfer', provider: 'codex', model: 'm', continueAfterUsage: true});
    assert.equal(prepared.continuedGoalObjective, 'Original goal');
    assert.match(prepared.text, /Original goal/);
    assert.throws(() => controller.prepareSend(chat.id, {actionId: 'retry-stopped-provider', provider: 'claude', model: 'm', continueAfterUsage: true}), /different provider/);
  } finally { await controller.close(); store.close(); }
});

test("usage continuations preserve their origin through failed startup and deduplicate after usage clears", async (t) => {
  for (const [from, to] of [["codex", "claude"], ["claude", "codex"]]) await t.test(`${from} to ${to}`, async () => {
    const store = new Store(":memory:"), controller = new Controller(store, {});
    controller.providers = [from, to].map((id) => ({ id, name: id, connected: true, models: [{ id: "m", efforts: [] }] }));
    const chat = store.createConversation({ projectId: store.addProject("Fixture", process.cwd()).id, provider: from, model: "m", mode: "goal" });
    const original = "Ship every requirement. ".repeat(220);
    const source = store.createRun({ conversationId: chat.id, actionId: `origin-${from}-usage-stop`, provider: from, model: "m", text: original });
    store.setRun(source.id, "failed", null, "Included usage exhausted");
    store.setGoalState(chat.id, from, source.id, "usageLimited", original);
    store.setUsageStop(chat.id, "Included usage exhausted", source.id);
    let starts = 0;
    controller.runners[to] = async (ctx) => {
      starts++;
      assert.ok(ctx.goalObjective.includes(original));
      assert.ok(ctx.text.includes(original.trim()));
      ctx.emit("work", { kind: "provider-startup", phase: "initialize", state: "starting" });
      if (starts === 1) throw new Error("Startup timed out");
      ctx.emit("nativeTurn", { id: "working" });
      ctx.emit("text", { nativeId: "reply", text: "Continuing" });
      ctx.goalState("complete");
      return { status: "completed" };
    };
    const submit = (actionId) => controller.send(chat.id, { actionId, provider: to, model: "m", mode: "goal", continueAfterUsage: true });
    try {
      const failed = submit(`failed-transfer-${from}-to-${to}`);
      await controller.active.get(chat.id).task;
      assert.equal(store.run(failed.id).status, "failed");
      assert.equal(store.conversation(chat.id).usage_stopped_provider, from);
      assert.equal(store.conversation(chat.id).usage_stopped_run_id, source.id);
      const actionId = `retry-transfer-${from}-to-${to}`;
      const success = submit(actionId);
      await controller.active.get(chat.id).task;
      assert.equal(store.run(success.id).status, "completed", store.run(success.id).error);
      assert.equal(store.conversation(chat.id).usage_stopped_at, null);
      controller.providers = [];
      const duplicate = submit(actionId);
      assert.equal(duplicate.id, success.id);
      assert.equal(duplicate.duplicate, true);
      assert.equal(starts, 2);
    } finally { await controller.close(); store.close(); }
  });
});

test("stopping an ordinary chat never creates a resumable Goal", async () => {
  const store = new Store(":memory:"), controller = new Controller(store, {});
  const chat = store.createConversation({ projectId: store.addProject("Fixture", process.cwd()).id, provider: "claude", model: "m" });
  controller.providers = [{ id: "claude", models: [{ id: "m", efforts: [] }] }];
  const ready = Promise.withResolvers();
  controller.runners.claude = async (ctx) => {
    ready.resolve();
    await new Promise((resolve) => ctx.signal.addEventListener("abort", resolve, { once: true }));
    ctx.pauseConfirmed();
    return { status: "cancelled" };
  };
  try {
    controller.send(chat.id, { actionId: "stop-ordinary-chat-fixture", text: "Task", provider: "claude", model: "m" });
    const task = controller.active.get(chat.id).task;
    await ready.promise;
    controller.cancel(chat.id);
    await task;
    assert.equal(store.conversation(chat.id).sessions.claude?.goal, undefined);
  } finally { await controller.close(); store.close(); }
});

test("a usage reset resume continues the same model once a reading is clear", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  const project = store.addProject("resume", process.cwd());
  const reason = "Included Codex quota is exhausted.";
  controller.providers = [{
    id: "codex",
    name: "Codex",
    connected: true,
    blockReason: reason,
    models: [{ id: "m", efforts: [] }],
  }];
  const stopped = (name) => {
    const chat = store.createConversation({
      projectId: project.id,
      provider: "codex",
      model: "m",
      title: name,
    });
    const run = store.createRun({
      conversationId: chat.id,
      actionId: `usage-stop-${name}`,
      provider: "codex",
      model: "m",
      text: "Do the work",
    });
    store.setRun(run.id, "failed", null, reason);
    store.setUsageStop(chat.id, reason, run.id);
    store.addMessage({
      conversationId: chat.id,
      role: "assistant",
      provider: "codex",
      model: "m",
      content: `${name} made partial progress.`,
    });
    store.updateConversation(chat.id, {
      sessions: { codex: { id: `thread-${name}`, tools: hostToolsKey } },
    });
    return chat;
  };
  const first = stopped("first"),
    second = stopped("second");
  let release = () => {};
  let entered;
  const seen = [];
  controller.runners.codex = async (ctx) => {
    seen.push({
      text: ctx.text,
      model: ctx.model,
      session: ctx.session?.id,
      handoff: ctx.handoff,
    });
    if (seen.length === 1) {
      entered();
      await new Promise((resolve) => { release = resolve; });
    }
    ctx.emit("nativeTurn", { id: `resumed-${seen.length}` });
    ctx.emit("text", { nativeId: `reply-${seen.length}`, text: `Continued ${seen.length}` });
    return { status: "completed" };
  };
  try {
    controller.providers[0].blockReason = null;
    controller.providers[0].usage = { authoritative: true, readingStartedAt: Date.now() - 1000 };
    controller.armUsageResume(first.id);
    controller.armUsageResume(second.id);
    assert.equal(controller.active.size, 0);
    controller.resumeUsageWaits();
    assert.equal(controller.active.size, 0, "a cached available reading is insufficient");
    assert.throws(
      () => controller.prepareSend(first.id, {
        actionId: "usage-reset-still-exhausted",
        provider: "codex",
        model: "m",
        resumeAfterUsageReset: true,
      }),
      /Usage has not reset yet/,
    );
    assert.throws(
      () => controller.prepareSend(first.id, {
        actionId: "usage-reset-other-provider",
        provider: "claude",
        model: "m",
        resumeAfterUsageReset: true,
      }),
      /provider that ran out/,
    );
    const action = store.conversation(first.id).usage_resume_action;
    const readingStartedAt = Date.parse(store.conversation(second.id).usage_resume_at) + 1;
    controller.providers[0].usage = { authoritative: false, readingStartedAt };
    controller.resumeUsageWaits();
    assert.equal(controller.active.size, 0, "an unverified reading is insufficient");
    controller.providers[0].usage = { authoritative: true, readingStartedAt };
    const running = new Promise((resolve) => { entered = resolve; });
    controller.resumeUsageWaits();
    assert.equal(controller.active.get(first.id)?.run.model, "m");
    assert.equal(store.conversation(first.id).usage_resume_at, null);
    assert.ok(store.conversation(second.id).usage_resume_at);
    assert.equal(controller.active.has(second.id), false);
    await running;
    release();
    await controller.active.get(first.id).task;
    assert.equal(seen[0].model, "m");
    assert.equal(seen[0].session, "thread-first");
    assert.equal(seen[0].handoff, "");
    assert.match(seen[0].text, /Included usage has reset/);
    assert.equal(store.conversation(first.id).provider, "codex");
    controller.resumeUsageWaits();
    await controller.active.get(second.id).task;
    assert.equal(seen.length, 2);
    assert.equal(seen[1].session, "thread-second");
    store.setUsageStop(first.id, reason, store.conversation(first.id).usage_stopped_run_id);
    store.db.prepare(
      "UPDATE conversations SET usage_resume_at=?, usage_resume_action=?, usage_resume_error=NULL WHERE id=?",
    ).run(new Date().toISOString(), action, first.id);
    controller.providers[0].usage.readingStartedAt = Date.now() + 1;
    controller.resumeUsageWaits();
    assert.equal(seen.length, 2);
    assert.equal(store.conversation(first.id).usage_resume_at, null);

    const cancelled = stopped("cancelled");
    controller.armUsageResume(cancelled.id);
    controller.cancelUsageResume(cancelled.id);
    controller.providers[0].usage.readingStartedAt = Date.now() + 1;
    controller.resumeUsageWaits();
    assert.equal(controller.active.size, 0, "a pending reading cannot revive a cancelled wait");
    assert.equal(seen.length, 2);
  } finally {
    release?.();
    await controller.close();
    store.close();
  }
});

test("an armed usage wait survives host restart and a second quota rejection creates a new stop", async (t) => {
  const store = new Store(":memory:");
  const initial = new Controller(store, {});
  const controller = new Controller(store, {});
  const reason = "Included Codex quota is exhausted.";
  const chat = store.createConversation({
    projectId: store.addProject("restart-resume", process.cwd()).id,
    provider: "codex",
    model: "m",
  });
  const run = store.createRun({
    conversationId: chat.id,
    actionId: "restart-usage-stop-run",
    provider: "codex",
    model: "m",
    text: "Keep going",
  });
  store.setRun(run.id, "failed", null, reason);
  store.setUsageStop(chat.id, reason, run.id);
  const armed = initial.armUsageResume(chat.id);
  await initial.close();

  let checks = 0;
  controller.refreshProviders = async () => {
    checks++;
    controller.providers = [{
      id: "codex",
      connected: true,
      models: [{ id: "m", efforts: [] }],
      usage: { authoritative: true, readingStartedAt: Date.parse(armed.usage_resume_at) + 1 },
    }];
    controller.resumeUsageWaits();
  };
  controller.runners.codex = async () => { throw new Error(reason); };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    controller.scheduleProviderRefresh();
    t.mock.timers.tick(59_999);
    assert.equal(checks, 0);
    t.mock.timers.tick(1);
    assert.equal(checks, 1);
    const resumed = controller.active.get(chat.id);
    assert.equal(resumed.run.action_id, armed.usage_resume_action);
    await resumed.task;
    const stopped = store.conversation(chat.id);
    assert.equal(stopped.usage_stopped_run_id, resumed.run.id);
    assert.equal(stopped.usage_resume_at, null);
    controller.resumeUsageWaits();
    assert.equal(controller.active.size, 0);
  } finally {
    await controller.close();
    store.close();
  }
});

test("cancelling a usage resume leaves the stopped chat unchanged", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  const reason = "Included Codex quota is exhausted.";
  controller.providers = [{
    id: "codex",
    name: "Codex",
    connected: true,
    blockReason: reason,
    models: [{ id: "m", efforts: ["low"] }],
  }];
  const project = store.addProject("cancel-resume", process.cwd());
  const chat = store.createConversation({
    projectId: project.id,
    provider: "codex",
    model: "m",
    effort: "low",
  });
  const run = store.createRun({
    conversationId: chat.id,
    actionId: "cancel-usage-stop-run",
    provider: "codex",
    model: "m",
    text: "Keep going",
  });
  store.setRun(run.id, "failed", null, reason);
  store.setUsageStop(chat.id, reason, run.id);
  let starts = 0;
  controller.runners.codex = async (ctx) => {
    starts += 1;
    ctx.emit("nativeTurn", { id: "user-turn" });
    ctx.emit("text", { nativeId: "user-reply", text: ctx.text });
    return { status: "completed" };
  };
  try {
    controller.armUsageResume(chat.id);
    controller.setMode(chat.id, "ask");
    assert.equal(store.conversation(chat.id).usage_resume_at, null);
    assert.equal(store.conversation(chat.id).usage_stopped_at !== null, true);
    controller.armUsageResume(chat.id);
    controller.providers[0].blockReason = null;
    const sent = controller.send(chat.id, {
      actionId: "user-message-cancels-usage-resume",
      text: "Take a different approach",
      provider: "codex",
      model: "m",
      effort: "low",
    });
    await controller.active.get(chat.id).task;
    assert.equal(store.run(sent.id).status, "completed");
    assert.equal(store.conversation(chat.id).usage_resume_at, null);
    assert.equal(starts, 1);
    assert.ok(
      store.messages(chat.id).some(
        (message) => message.role === "user" && message.content === "Take a different approach",
      ),
    );
    store.setUsageStop(chat.id, reason, run.id);
    controller.providers[0].models[0].disabled = true;
    controller.armUsageResume(chat.id);
    controller.providers[0].usage = { authoritative: true, readingStartedAt: Date.now() + 1 };
    controller.resumeUsageWaits();
    assert.equal(store.conversation(chat.id).usage_resume_at, null);
    assert.match(store.conversation(chat.id).usage_resume_error, /available model/);
    assert.equal(starts, 1);
  } finally {
    await controller.close();
    store.close();
  }
});

test("a Goal resumes its saved objective on the same provider after usage resets", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  const reason = "Included Codex quota is exhausted.";
  controller.providers = [{
    id: "codex",
    name: "Codex",
    connected: true,
    blockReason: reason,
    models: [{ id: "m", efforts: [] }],
  }];
  const chat = store.createConversation({
    projectId: store.addProject("goal-resume", process.cwd()).id,
    provider: "codex",
    model: "m",
    mode: "goal",
  });
  const run = store.createRun({
    conversationId: chat.id,
    actionId: "goal-usage-stop-run",
    provider: "codex",
    model: "m",
    text: "Ship the parser",
  });
  store.setRun(run.id, "failed", null, reason);
  store.setUsageStop(chat.id, reason, run.id);
  store.updateConversation(chat.id, {
    mode: "goal",
    sessions: { codex: { id: "goal-thread" } },
  });
  store.setGoalState(chat.id, "codex", run.id, "usageLimited", "Ship the parser");
  store.addMessage({
    conversationId: chat.id,
    role: "assistant",
    provider: "codex",
    model: "m",
    content: "Started the parser.",
  });
  let seen;
  controller.runners.codex = async (ctx) => {
    seen = {
      text: ctx.text,
      resumeGoal: ctx.resumeGoal,
      goalObjective: ctx.goalObjective,
      handoff: ctx.handoff,
      session: ctx.session?.id,
    };
    ctx.emit("nativeTurn", { id: "goal-resumed" });
    ctx.emit("text", { nativeId: "goal-reply", text: "Continuing the goal." });
    ctx.goalState("active");
    return { status: "completed" };
  };
  try {
    controller.armUsageResume(chat.id);
    assert.equal(controller.active.size, 0);
    controller.providers[0].blockReason = null;
    controller.providers[0].usage = { authoritative: true, readingStartedAt: Date.now() + 1 };
    controller.resumeUsageWaits();
    await controller.active.get(chat.id).task;
    assert.equal(seen.resumeGoal, true);
    assert.equal(seen.goalObjective, "Ship the parser");
    assert.equal(seen.session, "goal-thread");
    assert.equal(seen.handoff, "");
    assert.match(seen.text, /Included usage has reset/);
    assert.match(seen.text, /The goal is still:\nShip the parser/);
    assert.equal(store.conversation(chat.id).provider, "codex");
    assert.equal(store.conversation(chat.id).model, "m");
    assert.equal(store.conversation(chat.id).usage_stopped_at, null);
    assert.equal(store.conversation(chat.id).usage_resume_at, null);
    assert.equal(
      store.messages(chat.id).filter((message) => message.role === "user").at(-1).content,
      seen.text,
    );
  } finally {
    await controller.close();
    store.close();
  }
});

test("a Goal waits for each usage reset on its own", async () => {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  const reason = "You’ve hit your usage limit. Try again at 6:15 PM.";
  controller.providers = [{
    id: "codex",
    name: "Codex",
    connected: true,
    models: [{ id: "m", efforts: [] }],
  }];
  const chat = store.createConversation({
    projectId: store.addProject("goal-cycle", process.cwd()).id,
    provider: "codex",
    model: "m",
    mode: "goal",
  });
  let turns = 0, works = true;
  controller.runners.codex = async (ctx) => {
    turns += 1;
    if (works) {
      ctx.emit("nativeTurn", { id: `cycle-${turns}` });
      ctx.emit("text", { nativeId: `cycle-reply-${turns}`, text: "Working." });
    }
    return { status: "failed", error: reason };
  };
  const reset = async () => {
    controller.providers[0].usage = { authoritative: true, readingStartedAt: Date.now() + 1 };
    controller.resumeUsageWaits();
    await controller.active.get(chat.id).task;
  };
  try {
    controller.send(chat.id, {
      actionId: "goal-cycle-start",
      text: "Ship the parser",
      provider: "codex",
      model: "m",
    });
    await controller.active.get(chat.id).task;
    assert.ok(store.conversation(chat.id).usage_resume_at);
    await reset();
    assert.equal(turns, 2);
    assert.ok(store.conversation(chat.id).usage_resume_at);
    // A resume rejected before any work stops waiting for the owner.
    works = false;
    await reset();
    assert.equal(turns, 3);
    assert.ok(store.conversation(chat.id).usage_stopped_at);
    assert.equal(store.conversation(chat.id).usage_resume_at, null);
  } finally {
    await controller.close();
    store.close();
  }
});
