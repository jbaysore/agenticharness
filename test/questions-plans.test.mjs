import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, writeFile, utimes, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { Store } from "../src/core/store.mjs";
import { Controller } from "../src/core/controller.mjs";
import {
  askUserTool,
  checkQuestions,
  claudeQuestionAnswers,
  codexQuestionAnswers,
  questionAnswer,
  questionAttachments,
  questionPage,
} from "../src/core/questions.mjs";
import { proposalText, taggedProposal, visibleReply } from "../src/core/plans.mjs";
import { readClaudePlan } from "../src/providers/claude.mjs";
import { runCodex } from "../src/providers/codex.mjs";
import { createHarness } from "../src/server.mjs";

const questions = [
  {
    id: "checks",
    question: "Which checks?",
    multiSelect: true,
    options: [
      { label: "Browser, desktop", description: "Check the desktop." },
      { label: "Unit", description: "Check mappings." },
    ],
  },
];
async function waitFor(check) {
  const end = Date.now() + 3000;
  while (!check()) {
    assert.ok(Date.now() < end, "Timed out waiting for fixture");
    await new Promise((done) => setTimeout(done, 5));
  }
}
function fixture(t, provider = "codex", mode = "plan", permissions = "manual") {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  const chat = store.createConversation({
    projectId: store.addProject("Questions", process.cwd()).id,
    provider,
    mode,
    permissions,
  });
  controller.providers = [
    { id: provider, models: [{ id: "fixture", efforts: [] }] },
  ];
  t.after(async () => {
    await controller.close();
    store.close();
  });
  let action = 0;
  const start = (runner, options = {}) => {
    controller.runners[provider] = runner;
    const run = controller.send(chat.id, {
      text: "Review the proposal",
      provider,
      model: "fixture",
      actionId: "interface-fixture-" + ++action,
      ...options,
    });
    return { run, task: controller.active.get(chat.id).task };
  };
  return { store, controller, chat, start };
}

test("questions validate distinct IDs and usable options before waiting", () => {
  assert.equal(checkQuestions({ questions }), questions);
  assert.throws(() => checkQuestions({ questions: [] }), /one to three/);
  assert.throws(
    () => checkQuestions({ questions: [questions[0], questions[0]] }),
    /unique/,
  );
  assert.throws(
    () =>
      checkQuestions({ questions: [{ ...questions[0], multiSelect: "yes" }] }),
    /boolean/,
  );
  assert.throws(
    () =>
      checkQuestions({ questions: [{ ...questions[0], options: ["a", "b"] }] }),
    /labels/,
  );
  assert.throws(
    () =>
      checkQuestions({
        questions: [{ id: "a", question: "Which?", answer: "nope" }],
      }),
    /choice, text, or done/,
  );
  assert.throws(
    () =>
      checkQuestions({
        questions: [{ id: "a", question: "Which code?", answer: "text", options: questions[0].options }],
      }),
    /does not take options/,
  );
  assert.throws(
    () =>
      checkQuestions({
        questions: [{ id: "a", question: "Merge it.", answer: "done", options: questions[0].options }],
      }),
    /does not take options/,
  );
  assert.throws(
    () =>
      checkQuestions({
        questions: [{ id: "a", question: "Which?", answer: "choice" }],
      }),
    /labels/,
  );
  assert.equal(
    checkQuestions({
      questions: [{ id: "code", question: "What is the code?", answer: "text", placeholder: "Release code" }],
    })[0].placeholder,
    "Release code",
  );
});

test("a done question confirms immediately and a text question waits for a value", () => {
  const asked = [
    { id: "act", question: "Merge it.", answer: "done" },
    { id: "code", question: "What is the code?", answer: "text" },
  ];
  const open = questionPage(asked, {});
  assert.equal(open.confirm, true);
  assert.equal(open.primary, "next");
  assert.equal(open.primaryEnabled, true);
  const last = questionPage(asked, { act: "Done" }, 1);
  assert.equal(last.confirm, false);
  assert.equal(last.primary, "send");
  assert.equal(last.primaryEnabled, false);
  const ready = questionPage(asked, { act: "Done", code: "rc-9" }, 1);
  assert.equal(ready.primaryEnabled, true);
  assert.equal(questionAnswer(asked[0], {}), undefined);
  assert.equal(questionAnswer(asked[0], { done: true }), "Done");
  assert.equal(questionAnswer(asked[1], { text: "  rc-9  " }), "rc-9");
  assert.equal(questionAnswer(asked[1], { text: "   " }), undefined);
});

test("files in an answer box answer a written question and stay out of plain choices", () => {
  const text = { id: "shot", question: "Show me the bug.", answer: "text" },
    pick = {
      id: "pick",
      question: "Which?",
      multiSelect: true,
      options: [
        { label: "A", description: "First" },
        { label: "B", description: "Second" },
      ],
    },
    files = [{ id: "f1" }, { id: "f2" }];
  assert.equal(questionAnswer(text, { attachments: files }), "See attached files.");
  assert.equal(questionAnswer(text, { text: "here", attachments: files }), "here");
  assert.deepEqual(questionAttachments(text, { attachments: files }), ["f1", "f2"]);
  assert.equal(
    questionPage([text], { shot: questionAnswer(text, { attachments: files }) })
      .primaryEnabled,
    true,
  );
  // Files belong to Other; unchecking Other drops them from the answer.
  assert.deepEqual(
    questionAnswer(pick, { selected: [0], other: true, attachments: files }),
    ["A", "See attached files."],
  );
  assert.deepEqual(
    questionAttachments(pick, { selected: [0], other: false, attachments: files }),
    [],
  );
  assert.deepEqual(
    questionAnswer(pick, { selected: [1], other: false, attachments: files }),
    ["B"],
  );
});

test("attached files reach the agent as paths on the answer they belong to", async (t) => {
  const dataDir = await mkdtemp(join(process.cwd(), ".answer-files-")),
    store = new Store(":memory:"),
    controller = new Controller(store, { dataDir });
  t.after(async () => {
    store.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const project = store.addProject("fixture", "C:\\fixture"),
    other = store.addProject("other", "C:\\other"),
    chat = store.createConversation({ projectId: project.id }),
    run = store.createRun({
      conversationId: chat.id,
      actionId: "answer-files",
      provider: "claude",
      model: "test",
      text: "fixture",
    });
  const own = "11111111-1111-4111-8111-111111111111",
    foreign = "22222222-2222-4222-8222-222222222222";
  store.addAttachment({ id: own, projectId: project.id, name: "shot.png", type: "image/png", size: 3 });
  store.addAttachment({ id: foreign, projectId: other.id, name: "x.txt", type: "application/octet-stream", size: 1 });
  const questions = [
    { id: "why", question: "What happened?", answer: "text" },
    {
      id: "pick",
      question: "Which?",
      multiSelect: true,
      options: [
        { label: "A", description: "First" },
        { label: "B", description: "Second" },
      ],
    },
  ];
  const ask = () => {
    const waiting = controller.waitApproval(
      run,
      { kind: "question", questions },
      new AbortController().signal,
    );
    return { waiting, id: store.pendingApprovals(chat.id).at(-1).id };
  };
  const first = ask();
  assert.throws(
    () =>
      controller.answer(first.id, {
        allow: true,
        answers: { why: "See attached files.", pick: ["A"] },
        attachments: { why: [foreign] },
      }),
    /not found in this project/,
  );
  controller.answer(first.id, {
    allow: true,
    answers: { why: "See attached files.", pick: ["A", "also this"] },
    attachments: { why: [own], pick: [own], ghost: [foreign] },
  });
  const answered = await first.waiting;
  assert.match(answered.answers.why, /^See attached files\.\n\nFiles attached by the user/);
  assert.ok(answered.answers.why.includes(JSON.stringify(join(dataDir, "attachments", own, "shot.png"))));
  assert.equal(answered.answers.pick[0], "A");
  assert.match(answered.answers.pick[1], /^also this\n\nFiles attached/);
  assert.deepEqual(Object.keys(answered.attachments), ["why", "pick"]);
  assert.equal(answered.attachments.why[0].path, undefined);
  const plan = controller.waitApproval(
    run,
    { kind: "plan", plan: "Do it." },
    new AbortController().signal,
  );
  controller.answer(store.pendingApprovals(chat.id).at(-1).id, {
    allow: false,
    reason: "Match this mockup.",
    attachments: [own],
  });
  assert.match((await plan).reason, /^Match this mockup\.\n\nFiles attached by the user/);
});

test("several questions advance one page at a time and send only at the end", () => {
  const asked = [
    { id: "approach", question: "How?" },
    { id: "notes", question: "Notes?" },
  ];
  const open = questionPage(asked, { approach: undefined, notes: undefined });
  assert.equal(open.primary, "next");
  assert.equal(open.primaryEnabled, false);
  assert.equal(open.label, "Question 1 of 2");
  const ready = questionPage(asked, { approach: "Focused", notes: undefined });
  assert.equal(ready.primaryEnabled, true);
  const last = questionPage(
    asked,
    { approach: "Focused", notes: undefined },
    1,
  );
  assert.equal(last.primary, "send");
  assert.equal(last.primaryEnabled, false);
  assert.equal(last.canBack, true);
  const done = questionPage(asked, { approach: "Focused", notes: "Keep it" }, 1);
  assert.equal(done.primaryEnabled, true);
  const single = questionPage([asked[0]], { approach: undefined });
  assert.equal(single.paged, false);
  assert.equal(single.primary, "send");
  assert.equal(single.label, "");
});

test("native provider conversions preserve arrays and comma-containing labels", () => {
  const values = ["Browser, desktop", "Unit", "Mobile"];
  assert.deepEqual(
    codexQuestionAnswers(questions, {
      allow: true,
      answers: { checks: values },
    }),
    {
      checks: { answers: values },
    },
  );
  assert.deepEqual(codexQuestionAnswers(questions, { allow: false }), {
    checks: { answers: ["Cancelled by user"] },
  });
  assert.deepEqual(
    codexQuestionAnswers(questions, {
      allow: true,
      answers: { checks: "Legacy answer" },
    }),
    {
      checks: { answers: ["Legacy answer"] },
    },
  );
  assert.deepEqual(
    claudeQuestionAnswers({ checks: values, notes: "Keep focus" }),
    {
      checks: "Browser, desktop, Unit, Mobile",
      notes: "Keep focus",
    },
  );
});

for (const provider of ["codex", "claude", "cursor"])
  for (const mode of [
    "default",
    "ask",
    "plan",
    ...(provider === "cursor" ? [] : ["goal"]),
  ])
    test(`${provider}/${mode}: shared questions wait and return multiple selections intact`, async (t) => {
      const { store, controller, chat, start } = fixture(
        t,
        provider,
        mode,
        "override",
      );
      let received;
      const { task } = start(async (ctx) => {
        assert.ok(ctx.tools.some((tool) => tool.name === askUserTool.name));
        received = await ctx.history("ask_user", { questions });
        return { status: "completed" };
      });
      await waitFor(() => store.pendingApprovals(chat.id).length);
      assert.equal(received, undefined);
      controller.answer(store.pendingApprovals(chat.id)[0].id, {
        allow: true,
        answers: { checks: ["Browser, desktop", "Unit", "Mobile"] },
      });
      await task;
      assert.equal(store.conversation(chat.id).mode, mode);
      assert.deepEqual(received, {
        allow: true,
        answers: { checks: ["Browser, desktop", "Unit", "Mobile"] },
      });
      assert.equal(controller.bridgeQuestions.size, 0);
    });

test("cancelling a shared question releases its tool and bridge", async (t) => {
  const { store, controller, chat, start } = fixture(t);
  let received;
  const { task } = start(async (ctx) => {
    received = await ctx.history("ask_user", { questions });
    return { status: "completed" };
  });
  await waitFor(() => store.pendingApprovals(chat.id).length);
  controller.cancel(chat.id);
  await task;
  assert.equal(received.allow, false);
  assert.equal(controller.bridgeQuestions.size, 0);
});

test("the chat bubble keeps notes and hides the plan body", () => {
  assert.equal(
    visibleReply(
      "Changed the cache.\n<proposed_plan>Add caching.</proposed_plan>",
      "Add caching.",
    ),
    "Changed the cache.",
  );
  assert.equal(
    visibleReply("<proposed_plan>Add caching.</proposed_plan>", "Add caching."),
    "",
  );
  assert.equal(
    visibleReply("Checking.\n<proposed_plan>Still streaming", "Add caching."),
    "Checking.",
  );
  assert.equal(
    visibleReply(
      "Use a short note.\n\nAdd caching.\n\n<proposed_plan>Add caching.</proposed_plan>",
      "Add caching.",
    ),
    "Use a short note.",
  );
  assert.equal(
    visibleReply(
      "<proposed_plan>Old</proposed_plan>\nNote\n<proposed_plan>New</proposed_plan>",
      "New",
    ),
    "Note",
  );
  assert.equal(visibleReply("## Plan\n\nAdd caching.", "## Plan\n\nAdd caching."), "");
  assert.equal(
    visibleReply("Which cache should I use?", null),
    "Which cache should I use?",
  );
  assert.equal(visibleReply("Inspecting the code.", "Add caching."), "Inspecting the code.");
});

test("proposal extraction keeps the last complete proposal and ignores partial tags", () => {
  assert.equal(taggedProposal("Checking the code."), null);
  assert.equal(taggedProposal("<proposed_plan>Partial"), null);
  assert.equal(proposalText("Updated checks.\n<proposed_plan>Partial"), null);
  assert.equal(proposalText("Use a `<proposed_plan>` block."), "Use a `<proposed_plan>` block.");
  assert.equal(
    taggedProposal(
      "<proposed_plan>Old</proposed_plan>\n<proposed_plan>New</proposed_plan>",
    ),
    "New",
  );
  assert.equal(
    proposalText("  ## Build a parser\n\nTest it.  "),
    "## Build a parser\n\nTest it.",
  );
});

test("proposals survive snapshots, revisions replace them, and runs cannot borrow old plans", async (t) => {
  const { store, controller, chat, start } = fixture(t);
  const first = start(async (ctx) => {
    ctx.emit("text", {
      nativeId: "final",
      text: "<proposed_plan>First plan</proposed_plan>",
    });
    ctx.emit("text", {
      nativeId: "final",
      text: "<proposed_plan>Revised plan</proposed_plan>",
    });
    return { status: "completed" };
  });
  await first.task;
  assert.equal(
    store.conversationSnapshot(chat.id).proposedPlans[first.run.id],
    "Revised plan",
  );
  const next = start(async (ctx) => {
    await ctx.approve({ kind: "plan", title: "Confirm?" });
    return { status: "completed" };
  });
  await waitFor(() => store.pendingApprovals(chat.id).length);
  const approval = store.pendingApprovals(chat.id)[0];
  assert.equal(approval.request.plan, undefined);
  assert.throws(
    () => controller.answer(approval.id, { allow: true }),
    /complete plan/,
  );
  controller.answer(approval.id, { allow: false });
  await next.task;
  assert.equal(store.proposedPlans(chat.id)[next.run.id], undefined);
});

test("native approval uses and persists the current proposal", async (t) => {
  const { store, controller, chat, start } = fixture(t);
  const { run, task } = start(async (ctx) => {
    const answer = await ctx.approve({
      kind: "plan",
      title: "Build?",
      plan: "<proposed_plan>Native plan</proposed_plan>",
    });
    if (answer.allow) ctx.planApproved();
    return { status: "completed" };
  });
  await waitFor(() => store.pendingApprovals(chat.id).length);
  const approval = store.pendingApprovals(chat.id)[0];
  assert.equal(approval.request.plan, "Native plan");
  assert.equal(
    store.conversationSnapshot(chat.id).proposedPlans[run.id],
    "Native plan",
  );
  controller.answer(approval.id, { allow: true });
  await task;
  assert.equal(store.conversation(chat.id).mode, "default");
});

for (const provider of ["codex", "claude", "cursor"])
  test(`${provider}: declining a plan delivers and saves the user's feedback without leaving Plan`, async (t) => {
    const { store, controller, chat, start } = fixture(t, provider);
    let received;
    const { run, task } = start(async (ctx) => {
      const original = "<proposed_plan>Add caching</proposed_plan>";
      ctx.emit("text", { nativeId: "original", text: original });
      received = await ctx.approve({
        kind: "plan",
        title: "Build?",
        plan: "Add caching",
      });
      ctx.emit("text", { nativeId: "original", text: original + "\nI'll revise it." });
      const stale = await ctx.approve({ kind: "plan", title: "Use the old plan?" });
      assert.equal(stale.allow, false);
      ctx.emit("text", {
        nativeId: "revision",
        text: "Added invalidation.\n<proposed_plan>Implement caching with invalidation and test expiry.</proposed_plan>",
      });
      return { status: "completed" };
    });
    await waitFor(() => store.pendingApprovals(chat.id).length);
    assert.equal(received, undefined);
    const approval = store.pendingApprovals(chat.id)[0];
    controller.answer(approval.id, {
      allow: false,
      reason: "  Include cache invalidation.\nTest expiry.  ",
    });
    await task;
    assert.deepEqual(received, {
      allow: false,
      answers: {},
      reason: "Include cache invalidation.\nTest expiry.",
    });
    assert.deepEqual(store.approval(approval.id).response, received);
    assert.equal(store.conversation(chat.id).mode, "plan");
    assert.deepEqual(store.openPlan(chat.id), {
      runId: run.id,
      plan: "Implement caching with invalidation and test expiry.",
      mode: "plan",
    });
  });

for (const provider of ["codex", "claude", "cursor"])
  test(`${provider}: feedback on a finished plan recovers from a notes-only reply`, async (t) => {
    const { store, controller, chat, start } = fixture(t, provider, "default");
    const first = start(async (ctx) => {
      ctx.emit("text", {
        nativeId: "first",
        text: "<proposed_plan>Add a cache.</proposed_plan>",
      });
      return { status: "completed" };
    });
    await first.task;
    const attempts = [];
    const feedback = "/default is literal here. Test expiry.";
    const input = { actionId: "finished-feedback-fixture", text: feedback, planRevisionOf: first.run.id };
    const { run, task } = start(async (ctx) => {
      attempts.push(ctx.text);
      assert.equal(ctx.mode, "plan");
      assert.equal(ctx.isPlanRevision(), true);
      ctx.emit("text", {
        nativeId: "final",
        text: attempts.length === 1
          ? "I added coverage for expiration."
          : "<proposed_plan>Add a cache and test expiration.</proposed_plan>",
      });
      return { status: "completed" };
    }, input);
    await task;
    assert.equal(attempts.length, 2);
    for (const attempt of attempts) {
      assert.ok(attempt.includes("Add a cache."));
      assert.ok(attempt.includes(feedback));
    }
    assert.match(attempts[1], /previous attempt ended/);
    assert.deepEqual(store.openPlan(chat.id), {
      runId: run.id, plan: "Add a cache and test expiration.", mode: "plan",
    });
    assert.equal(store.runRequest(run.id), feedback);
    assert.equal(controller.send(chat.id, { ...input, provider, model: "fixture" }).id, run.id);
    assert.throws(() => controller.send(chat.id, {
      ...input, provider, model: "fixture", actionId: "stale-feedback-fixture",
    }), /no longer open/);
  });

for (const outcome of ["empty", "declined question", "answered question", "cancelled"])
  test(`native feedback withdraws the old proposal after a revision ends ${outcome}`, async (t) => {
    const { store, controller, chat, start } = fixture(t, "claude");
    let attempts = 0;
    const { run, task } = start(async (ctx) => {
      if (++attempts === 1) {
        await ctx.approve({ kind: "plan", plan: "Stale cache plan", title: "Build?" });
        if (outcome.endsWith("question")) {
          const answer = await ctx.approve({ kind: "question", title: "Clarify", questions });
          if (answer.allow)
            ctx.emit("proposed-plan", { text: "Revised cache plan after clarification" });
        }
        if (outcome === "cancelled") controller.cancel(chat.id);
      }
      return { status: "completed" };
    });
    await waitFor(() => store.pendingApprovals(chat.id).length);
    controller.answer(store.pendingApprovals(chat.id)[0].id, {
      allow: false,
      reason: "Revise cache invalidation.",
    });
    if (outcome.endsWith("question")) {
      await waitFor(() => store.pendingApprovals(chat.id)[0]?.request.kind === "question");
      assert.equal(attempts, 1);
      assert.equal(store.openPlan(chat.id), null);
      controller.answer(store.pendingApprovals(chat.id)[0].id, {
        allow: outcome === "answered question",
        answers: { checks: ["Unit"] },
      });
    }
    await task;
    assert.equal(attempts, outcome === "empty" ? 2 : 1);
    if (outcome === "answered question") {
      assert.equal(store.openPlan(chat.id).plan, "Revised cache plan after clarification");
    } else {
      assert.equal(store.openPlan(chat.id), null);
      assert.equal(store.proposedPlans(chat.id)[run.id], "Stale cache plan");
    }
    if (outcome === "empty") {
      assert.equal(store.run(run.id).status, "failed");
      assert.match(store.run(run.id).error, /without submitting a complete revised plan/);
    }
  });

test("Codex's native plan survives the revision's plain final message", async () => {
  const rpc = new EventEmitter();
  rpc.close = () => { rpc.closed = true; };
  rpc.call = async (method) => {
    if (method === "account/read") return { account: { type: "chatgpt" } };
    if (method === "account/rateLimits/read") return {
      ordinaryUsageAllowed: true,
      rateLimits: { primary: { usedPercent: 1 }, credits: { hasCredits: false, unlimited: false } },
    };
    if (method === "config/read") return { config: { model_provider: "openai" } };
    if (method === "thread/start") return { thread: { id: "planner" } };
    if (method === "turn/start") {
      setImmediate(() => {
        for (const item of [
          { id: "plan", type: "plan", text: "# Complete revision\n\nTest cache expiry." },
          { id: "note", type: "agentMessage", phase: "final_answer", text: "Added expiry checks." },
        ]) {
          rpc.emit("notification", { method: "item/completed", params: { item } });
        }
        rpc.emit("notification", {
          method: "turn/completed",
          params: { turn: { id: "turn", status: "completed" } },
        });
      });
      return { turn: { id: "turn" } };
    }
    assert.fail("Unexpected Codex call " + method);
  };
  const proposals = [];
  const result = await runCodex({
    project: { path: process.cwd() },
    mode: "plan",
    text: "Revise the cache proposal",
    model: "fixture",
    isPlanRevision: () => true,
    signal: new AbortController().signal,
    emit: (type, payload) => {
      if (type === "proposed-plan") proposals.push(payload.text);
    },
    saveSession() {},
  }, { open: async () => rpc });
  assert.equal(result.status, "completed");
  assert.deepEqual(proposals, ["# Complete revision\n\nTest cache expiry."]);
});

test("a proposal streamed in chunks is captured only when its closing tag arrives", async (t) => {
  const { store, chat, start } = fixture(t, "cursor");
  const { run, task } = start(async (ctx) => {
    ctx.emit("text", {
      nativeId: "streamed",
      delta: "<proposed_plan>Streamed proposal</proposed_",
    });
    assert.deepEqual(store.proposedPlans(chat.id), {});
    ctx.emit("text", { nativeId: "streamed", delta: "plan>" });
    ctx.emit("text", { nativeId: "streamed", delta: "\n" });
    return { status: "completed" };
  });
  await task;
  assert.equal(
    store.conversationSnapshot(chat.id).proposedPlans[run.id],
    "Streamed proposal",
  );
  const count = store.db
    .prepare(
      "SELECT COUNT(*) AS n FROM events WHERE run_id=? AND type='proposed-plan'",
    )
    .get(run.id).n;
  assert.equal(count, 1);
});

test("Claude reads only current-run markdown in its chat's plan directory", async (t) => {
  await mkdir(resolve(".local"), { recursive: true });
  const dir = await mkdtemp(resolve(".local/claude-plans-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const since = Date.now() - 1000;
  await writeFile(join(dir, "old.md"), "Old plan");
  await utimes(join(dir, "old.md"), new Date(0), new Date(0));
  await writeFile(join(dir, "notes.txt"), "Not a plan");
  await mkdir(join(dir, "directory.md"));
  assert.equal(await readClaudePlan(dir, since), null);
  await writeFile(
    join(dir, "current.md"),
    "<proposed_plan>Current plan</proposed_plan>",
  );
  assert.equal(await readClaudePlan(dir, since), "Current plan");
  assert.equal(await readClaudePlan(join(dir, "missing"), since), null);
});

test("Cursor's authenticated HTTP bridge offers questions, waits, returns arrays, and expires", async (t) => {
  await mkdir(".local", { recursive: true });
  const dataDir = await mkdtemp(resolve(".local/question-bridge-"));
  const projectPath = join(dataDir, "project");
  await mkdir(projectPath);
  const app = await createHarness({ dataDir, port: 0, startProviders: false });
  t.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const chat = app.store.createConversation({
    projectId: app.store.addProject("Bridge", projectPath).id,
    provider: "cursor",
    mode: "ask",
  });
  app.controller.providers = [
    { id: "cursor", models: [{ id: "fixture", efforts: [] }] },
  ];
  let headers, received;
  app.controller.runners.cursor = async (ctx) => {
    const env = Object.fromEntries(
      ctx.mcpServers[0].env.map(({ name, value }) => [name, value]),
    );
    headers = {
      Authorization: "Bearer " + env.HARNESS_BRIDGE_TOKEN,
      "Content-Type": "application/json",
    };
    const list = await fetch(app.runtime.origin + "/internal/tools", {
      headers,
    });
    assert.ok(
      (await list.json()).tools.some((tool) => tool.name === "ask_user"),
    );
    const result = await fetch(app.runtime.origin + "/internal/history", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "ask_user", arguments: { questions } }),
    });
    assert.equal(result.status, 200);
    received = await result.json();
    return { status: "completed" };
  };
  app.controller.send(chat.id, {
    text: "Ask about environments",
    provider: "cursor",
    model: "fixture",
    actionId: "bridge-question-fixture",
  });
  const task = app.controller.active.get(chat.id).task;
  await waitFor(() => app.store.pendingApprovals(chat.id).length);
  assert.equal(received, undefined);
  const approval = app.store.pendingApprovals(chat.id)[0];
  const answer = await fetch(
    app.runtime.origin + "/api/approvals/" + approval.id,
    {
      method: "POST",
      headers: { "X-Harness-Client": "1", "Content-Type": "application/json" },
      body: JSON.stringify({
        allow: true,
        answers: { checks: ["Browser, desktop", "Unit"] },
      }),
    },
  );
  assert.equal(answer.status, 200);
  await task;
  assert.deepEqual(received, {
    allow: true,
    answers: { checks: ["Browser, desktop", "Unit"] },
  });
  assert.equal(
    (await fetch(app.runtime.origin + "/internal/tools", { headers })).status,
    401,
  );
});

test("a newer plan closes the older one still waiting in the same run", async (t) => {
  const { store, chat, start } = fixture(t, "cursor");
  const answers = [];
  const { task } = start(async (ctx) => {
    const first = ctx.approve({ kind: "plan", title: "Plan", plan: "First" });
    await waitFor(() => store.pendingApprovals(chat.id).length === 1);
    const second = ctx.approve({ kind: "plan", title: "Plan", plan: "Second" });
    answers.push(await first);
    assert.equal(store.pendingApprovals(chat.id)[0].request.plan, "Second");
    answers.push(await Promise.race([second, Promise.resolve("waiting")]));
    return { status: "completed" };
  });
  await task;
  assert.deepEqual(answers[0], {
    allow: false,
    answers: {},
    reason: "Superseded by a newer plan.",
  });
  assert.equal(answers[1], "waiting");
  assert.equal(store.openPlan(chat.id).plan, "Second");
});

test("only a finished, unapproved plan stays open", async (t) => {
  const { store, controller, chat, start } = fixture(t, "codex", "default");
  // A tagged plan at the end of a Default turn still gets a card.
  let turn = start(async (ctx) => {
    ctx.emit("text", {
      nativeId: "final",
      text: "Here is the plan.\n<proposed_plan>Default plan</proposed_plan>",
    });
    return { status: "completed" };
  });
  await turn.task;
  assert.deepEqual(store.openPlan(chat.id), {
    runId: turn.run.id,
    plan: "Default plan",
    mode: "default",
  });
  // An ordinary reply leaves no plan open.
  turn = start(async (ctx) => {
    ctx.emit("text", { nativeId: "final", text: "Done." });
    return { status: "completed" };
  });
  await turn.task;
  assert.equal(store.openPlan(chat.id), null);
  // A plan approved during its run is not offered again.
  store.updateConversation(chat.id, { mode: "plan" });
  turn = start(async (ctx) => {
    await ctx.approve({ kind: "plan", title: "Build?", plan: "Approved plan" });
    return { status: "completed" };
  });
  await waitFor(() => store.pendingApprovals(chat.id).length);
  controller.answer(store.pendingApprovals(chat.id)[0].id, { allow: true });
  await turn.task;
  assert.equal(store.openPlan(chat.id), null);
});

test("a Plan turn's untagged answer becomes its proposal unless it asks a question", async (t) => {
  const { store, chat, start } = fixture(t, "claude");
  let turn = start(async (ctx) => {
    ctx.emit("text", { nativeId: "final", text: "## Plan\n\nAdd caching." });
    return { status: "completed" };
  });
  await turn.task;
  assert.equal(store.openPlan(chat.id).plan, "## Plan\n\nAdd caching.");
  turn = start(async (ctx) => {
    ctx.emit("text", { nativeId: "final", text: "Which cache should I use?" });
    return { status: "completed" };
  });
  await turn.task;
  assert.equal(store.openPlan(chat.id), null);
});
