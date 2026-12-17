import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/core/store.mjs";
import {
  readRules,
  saveRules,
  workerAvailability,
} from "../src/core/rules.mjs";

const providers = () => [
  {
    id: "claude",
    name: "Claude Code",
    connected: true,
    models: [
      { id: "opus", name: "Opus", efforts: ["low", "high"] },
      { id: "haiku", name: "Haiku", efforts: [] },
    ],
  },
  {
    id: "codex",
    name: "Codex",
    connected: true,
    models: [
      { id: "big", name: "Big", efforts: ["low", "medium"] },
      { id: "mini", name: "Mini", efforts: ["low", "medium"] },
      { id: "retired", name: "Retired", efforts: [], disabled: true },
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    connected: true,
    models: [{ id: "composer", name: "Composer", efforts: [] }],
  },
];
const haiku = { provider: "claude", model: "haiku", effort: null },
  mini = { provider: "codex", model: "mini", effort: "low" };

test("nothing is chosen until the user chooses, and a saved choice is kept", () => {
  const store = new Store(":memory:");
  assert.deepEqual(readRules(store), {
    instructions: "",
    review: {
      codex: null, claude: null, primaryProvider: "codex", fallbackEnabled: true,
      plan: { primaryProvider: "independent", fallbackEnabled: true, codex: null, claude: null },
    },
    consult: { enabled: false },
  });
  const saved = saveRules(
    store,
    {
      instructions: "Prefer small diffs.",
      consult: { enabled: true },
      // Worker delegation was removed; old clients may still send it.
      delegate: { enabled: true, workers: [haiku] },
    },
    providers(),
  );
  assert.equal(saved.consult.enabled, true);
  assert.equal(Object.hasOwn(saved, "delegate"), false);
  assert.deepEqual(readRules(store), saved);
  // A rule saved before the removal reads without it.
  store.setting("agent-rules", { ...saved, delegate: { enabled: true } });
  assert.deepEqual(readRules(store), saved);
  store.close();
});

test("rules are checked before they are saved", () => {
  const store = new Store(":memory:"),
    save = (instructions) => saveRules(store, { instructions }, providers());
  assert.throws(() => save("x".repeat(8001)), /at most 8,000/);
  assert.throws(() => saveRules(store, null, providers()), /object/);
  assert.equal(save("Short.").instructions, "Short.");
  store.close();
});

test("a worker is available exactly when its provider could run a turn", () => {
  const list = providers();
  assert.deepEqual(workerAvailability(haiku, list), {
    available: true,
    reason: null,
  });
  list[0].blockReason = "A Claude included-usage limit is exhausted.";
  assert.deepEqual(workerAvailability(haiku, list), {
    available: false,
    reason: "A Claude included-usage limit is exhausted.",
  });
  list[1].connected = false;
  assert.match(workerAvailability(mini, list).reason, /Codex is not connected/);
  assert.match(
    workerAvailability({ provider: "codex", model: "mini" }, []).reason,
    /not connected/,
  );
  const later = providers();
  later[1].models = later[1].models.filter((m) => m.id !== "mini");
  assert.match(workerAvailability(mini, later).reason, /no longer offers mini/);
});
