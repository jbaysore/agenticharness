import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Store } from "../src/core/store.mjs";
import { Controller } from "../src/core/controller.mjs";
import {
  readRules,
  saveRules,
  saveReviewSettings,
} from "../src/core/rules.mjs";
import { mineFailures } from "../src/core/failure-mining.mjs";
import { runClaudeWorker } from "../src/providers/workers.mjs";
import { consultOffered } from "../src/core/consult.mjs";

const args = {
  reason: "owner_asked",
  question: "Which approach?",
  summary: "Choosing an implementation.",
};
function fixture(t, provider) {
  const store = new Store(":memory:"),
    controller = new Controller(store, {});
  controller.providers = ["codex", "claude"].map((id) => ({
    id,
    connected: true,
    models: [{ id: "base" }, { id: "reviewer", efforts: ["high"] }],
  }));
  const chat = store.createConversation({
    projectId: store.addProject("Fixture", process.cwd(), { scratch: true }).id,
    provider,
    mode: "ask",
    title: "Review",
  });
  t.after(async () => {
    await controller.close();
    store.close();
  });
  const calls = [],
    tools = [],
    results = [];
  let count = 0;
  const send = async (text, requests, beforeCall) => {
    controller.runners[provider] = async (ctx) => {
      tools.push(ctx.tools.map((t) => t.name));
      ctx.saveSession({ id: "fixture" });
      ctx.promptAccepted();
      beforeCall?.();
      results.push(
        ...(await Promise.all(
          requests.map((input) => ctx.history("consult", input)),
        )),
      );
      return { status: "completed" };
    };
    controller.send(chat.id, {
      actionId: "consult-fixture-" + ++count,
      text,
      provider,
      model: "base",
    });
    await controller.active.get(chat.id).task;
  };
  const other = provider === "claude" ? "codex" : "claude";
  controller.workers = {
    [other]: async (job) => {
      calls.push(job);
      return { text: "Try a transaction.", usage: { input: 20, output: 10 } };
    },
  };
  const enable = () => {
    saveRules(store, { consult: { enabled: true } }, controller.providers);
    saveReviewSettings(
      store,
      { plan: { [other]: { model: "reviewer", effort: "high" } } },
      controller.providers,
    );
  };
  return {
    send,
    enable,
    calls,
    tools,
    results,
    store,
    controller,
    chat,
    other,
  };
}

for (const provider of ["claude", "codex"])
  test(
    provider + " can consult only the other reviewer once per turn in Ask",
    async (t) => {
      const {
        send,
        enable,
        calls,
        tools,
        results,
        store,
        controller,
        chat,
        other,
      } = fixture(t, provider);
      await send("Ask " + other, [args]);
      assert.equal(tools[0].includes("consult"), false);
      assert.match(results[0].error, /not available/);
      enable();
      assert.equal(
        consultOffered(
          readRules(store),
          { provider: "cursor" },
          controller.providers,
        ),
        false,
      );
      await send("Do not ask " + other, [
        args,
        { ...args, reason: "stuck", tried: ["same", "same"] },
      ]);
      assert.ok(tools[1].includes("consult"));
      assert.ok(results[1].refused && results[2].refused);
      const request = { ...args, paths: ["package.json"] };
      await send("Please ask " + other + " about this.", [request, request]);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].model, "reviewer");
      assert.equal(calls[0].effort, "high");
      assert.equal(calls[0].mode, "consult");
      assert.match(calls[0].task, /agentic-harness/);
      assert.equal(results.filter((r) => r.answer).length, 1);
      assert.equal(results.filter((r) => r.refused).length, 3);
      const cards = Object.values(store.steps(chat.id))
        .flat()
        .filter((s) => s.consult);
      assert.equal(cards.length, 4);
      assert.match(
        cards.find((s) => s.status === "ok").consult.text,
        /transaction/,
      );
      assert.equal(mineFailures(store.db).totals.consult, 4);
      await send("Keep working", [
        args,
        {
          ...args,
          reason: "stuck",
          tried: ["Test failed", "Reverting failed"],
        },
      ]);
      assert.equal(results.at(-2).refused, true);
      assert.equal(calls.length, 2);
      controller.providers.find((p) => p.id === other).blockReason =
        "Usage limit";
      await send("Ask " + other, [args]);
      assert.equal(tools.at(-1).includes("consult"), false);
      assert.equal(calls.length, 2);
    },
  );

test("two failed attempts cannot override an explicit refusal", async (t) => {
  const { send, enable, calls, results } = fixture(t, "claude");
  enable();
  const stuck = { ...args, reason: "stuck", tried: ["A failed", "B failed"] };
  await send("Do not ask Codex.", [stuck]);
  assert.equal(calls.length, 0);
  assert.equal(results[0].refused, true);
  await send("Don't ask me about implementation details.", [stuck]);
  assert.equal(calls.length, 1);
});

test("turning consult off takes effect even when the tool was offered", async (t) => {
  const { send, enable, calls, results, store, controller } = fixture(
    t,
    "codex",
  );
  enable();
  await send("Ask Claude", [args], () => {
    saveRules(store, { consult: { enabled: false } }, controller.providers);
  });
  assert.equal(calls.length, 0);
  assert.equal(results[0].refused, true);
});

test("Claude consultant gets only bounded repository reads and plain text output", async () => {
  const result = await runClaudeWorker(
    {
      cwd: process.cwd(),
      mode: "consult",
      task: "Inspect",
      signal: new AbortController().signal,
    },
    {
      baseOptions: () => ({}),
      readAuth: async () => ({}),
      usageForAccount: () => ({ read: async () => ({}) }),
      queryFn: ({ prompt, options }) => ({
        close() {},
        async *[Symbol.asyncIterator]() {
          await prompt.next();
          assert.deepEqual(options.tools, []);
          assert.equal(options.outputFormat, undefined);
          assert.equal(options.settings.disableAllHooks, true);
          for (const name of ["Bash", "Edit", "Read", "StructuredOutput"])
            assert.equal((await options.canUseTool(name, {})).behavior, "deny");
          const client = new Client({ name: "consult", version: "1.0.0" }),
            [a, b] = InMemoryTransport.createLinkedPair();
          await options.mcpServers.repo.instance.connect(b);
          await client.connect(a);
          try {
            assert.deepEqual(
              (await client.listTools()).tools.map((t) => t.name),
              ["read_file", "list_files", "search_files"],
            );
            const read = () =>
              client.callTool({
                name: "read_file",
                arguments: { path: "package.json", lineCount: 2 },
              });
            for (let i = 0; i < 16; i++)
              assert.match((await read()).content[0].text, /agentic-harness/);
            assert.match((await read()).content[0].text, /limit reached/);
          } finally {
            await client.close();
          }
          yield { type: "result", result: "Answer" };
        },
      }),
    },
  );
  assert.equal(result.text, "Answer");
});

test("refused file selection preserves the allowance, usage exhaustion spends it without a fallback", async (t) => {
  const { controller, other, send, enable, results, store } = fixture(
    t,
    "claude",
  );
  enable();
  let refresh = 0,
    attempts = 0;
  controller.refreshProviders = async () => {
    refresh++;
  };
  controller.workers[other] = async () => {
    attempts++;
    throw Object.assign(new Error("Usage limit reached"), {
      unavailable: true,
    });
  };
  await send("Get a second opinion", [
    { ...args, paths: Array(21).fill("package.json") },
  ]);
  assert.match(results[0].reason, /20 paths/);
  await send("Ask Codex", [{ ...args, paths: ["../outside.txt"] }]);
  assert.equal(results[1].refused, true);
  await send("Ask Codex", [args, args]);
  assert.match(results[2].error, /Usage limit/);
  assert.equal(results[3].refused, true);
  assert.equal(refresh, 1);
  assert.equal(attempts, 1);
  assert.equal(
    mineFailures(store.db).environment.find((e) => e.key === "consult-usage")
      .count,
    1,
  );
});
