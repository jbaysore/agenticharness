import test from "node:test";
import assert from "node:assert/strict";
import {
  codexServerArgs,
  codexDynamicTools,
  CODEX_DEFERRED_TOOLS,
  CODEX_THREAD_FEATURES,
} from "../src/providers/codex.mjs";
import { hostTools } from "../src/core/host-tools.mjs";

test("Windows Codex launch keeps commands on the elevated private desktop", () => {
  const args = codexServerArgs("win32");
  assert.ok(args.includes("features.prefer_mxc=false"));
  assert.ok(args.includes('windows.sandbox="elevated"'));
  assert.equal(
    args.some(
      (arg) =>
        arg === "features.prefer_mxc=true" ||
        arg.includes("unelevated") ||
        arg.includes("sandbox_private_desktop"),
    ),
    false,
  );
});

test("non-Windows Codex launch does not select a Windows sandbox", () => {
  const args = codexServerArgs("linux");
  assert.equal(
    args.some(
      (arg) => arg.includes("prefer_mxc") || arg.includes("windows.sandbox"),
    ),
    false,
  );
});

test("rarely used Harness tools are deferred and everyday tools stay loaded in Codex", () => {
  const tools = codexDynamicTools(hostTools),
    namespace = tools.find((t) => t.type === "namespace"),
    loaded = tools.filter((t) => t.type === "function");
  assert.equal(namespace.name, "harness");
  assert.ok(namespace.description);
  assert.deepEqual(
    namespace.tools.map((t) => t.name).sort(),
    [...CODEX_DEFERRED_TOOLS].sort(),
  );
  assert.ok(namespace.tools.every((t) => t.type === "function" && t.deferLoading === true));
  for (const name of ["run_command", "land_changes", "watch_github_ci", "yield_to_watch", "rename_chat", "ask_user"])
    assert.ok(loaded.some((t) => t.name === name && t.deferLoading === undefined));
  assert.equal(loaded.length + namespace.tools.length, hostTools.length);
});

test("Codex threads leave out image generation and plugin install suggestions", () => {
  assert.deepEqual(CODEX_THREAD_FEATURES, {
    "features.image_generation": false,
    "features.tool_suggest": false,
  });
});
