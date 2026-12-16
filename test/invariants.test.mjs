import test from "node:test";
import assert from "node:assert/strict";
import { checkSource } from "../scripts/check-invariants.mjs";

const scan = (source, file = "src/example.mjs") => checkSource(file, source);
const spawn = 'import { spawn } from "node:child_process";\n';

test("checks launch options across imports, overloads, aliases and promisify", async () => {
  const errors = await scan(
    'import {execFile as file, spawnSync, execSync} from "child_process";\n' +
      'import cp from "node:child_process"; import {promisify as wrap} from "node:util";\n' +
      'const run=wrap(file); run("git", [], {stdio:"pipe"});\n' +
      'wrap(file)("git", {windowsHide:false});\n' +
      'cp.fork("runner"); spawnSync("git", []); execSync("git");\n' +
      'file("git",[],{windowsHide:true,windowsHide:false},done);',
  );
  assert.equal(errors.length, 6);
  assert.match(
    errors[0],
    /^src\/example.mjs:3:23 \[hidden-process\].*desktop.*windowsHide: true/,
  );
  assert.ok(errors.every((e) => e.includes("[hidden-process]")));
});

test("ignores unrelated calls, strings, shadowed imports and indeterminate options", async () => {
  assert.deepEqual(
    await scan(
      spawn +
        'spawn("git", [], {\n ...options, "windowsHide": true });\n' +
        'spawn("git", options); spawn("git", args, options);\n' +
        'pty.spawn("shell"); function use(spawn){spawn("mock")} // spawn("git")\n' +
        'const example = "spawn()";',
    ),
    [],
  );
});

test("tracks injected launch defaults but respects destructured mocks", async () => {
  const errors = await scan(
    spawn +
      "function login({spawnFn = spawn} = {}) { spawnFn(path, args, {env}); }\n" +
      'function fake({spawn}) { spawn("mock"); }',
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /:2:.*hidden-process/);
});

test("PID and saved record checks use distinct contracts", async () => {
  const errors = await scan(
    'import {processIdentity as lookup, killIfMatched} from "./process-identity.mjs";\n' +
      'import {commandControls as commands} from "./command-watch.mjs";\n' +
      "lookup(child.pid); lookup({pid:7}); commands.identity(current.runner);\n" +
      "commands.killIfMatched(watch.runner.pid); killIfMatched({pid:2});\n" +
      "lookup(pid); killIfMatched({pid,createdAt}); killIfMatched(recorded); other.identity(runner);",
  );
  assert.equal(errors.length, 4);
  assert.match(errors[1], /\[identity-pid\].*current.runner\?\.pid/);
  assert.match(errors[2], /\[kill-identity\].*PID reuse.*Pass watch.runner\./);
});

test("catches the original watcher regression without flagging other identity methods", async () => {
  const source =
    "this.commands.identity(current.runner); this.commands.identity(current.runner?.pid); this.commands.killIfMatched(watch.runner);";
  assert.equal((await scan(source, "src/core/watchers.mjs")).length, 1);
  assert.deepEqual(await scan(source), []);
});

test("a reason exempts exactly one call on the following line", async () => {
  const allow = "// invariant-ignore hidden-process: Show the editor.\n";
  assert.deepEqual(await scan(spawn + allow + 'spawn("editor");'), []);
  const errors = await scan(spawn + allow + 'spawn("editor"); spawn("git");');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /:3:18 /);
  for (const comment of [
    "hidden-process:",
    "unknown: reason",
    "hidden-process",
  ]) {
    const invalid = await scan(
      spawn + "// invariant-ignore " + comment + '\nspawn("git");',
    );
    assert.equal(invalid.length, 2);
    assert.match(invalid[0], /Invalid exemption/);
  }
  assert.match(
    (await scan(spawn + allow + 'spawn("git", {windowsHide:true});'))[0],
    /Unused exemption/,
  );
});
