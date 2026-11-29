import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readCommandResult, readProgress } from "../src/core/command-watch.mjs";
import {
  identitiesMatch,
  killIfMatched,
  processIdentity,
} from "../src/core/process-identity.mjs";

test("process identity matches this process and a reused id is not killed", async () => {
  const self = await processIdentity(process.pid);
  assert.ok(self?.createdAt);
  assert.equal(identitiesMatch(self, self), true);
  const shifted = {
    pid: self.pid,
    createdAt: new Date(Date.parse(self.createdAt) + 5000).toISOString(),
  };
  assert.equal(identitiesMatch(self, shifted), false);
  const kills = [];
  const outcome = await killIfMatched(self, {
    identity: async () => shifted,
    kill: async (pid) => kills.push(pid),
  });
  assert.equal(outcome.killed, false);
  assert.deepEqual(kills, []);
});

const until = async (read, accept, timeout = 30_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await read();
    if (accept(value)) return value;
    await delay(50);
  }
  assert.fail("Timed out waiting for the test command runner");
};

// Keep the fixture alive until the test observes the expected runner state.
// The deadline also lets the fixture exit if the test process is terminated.
const releaseFile = "release-fixture";
const afterRelease = (script) => `
  const deadline = Date.now() + 60_000;
  const poll = setInterval(() => {
    if (require("node:fs").existsSync("${releaseFile}")) {
      clearInterval(poll);
      ${script}
    } else if (Date.now() >= deadline) {
      clearInterval(poll);
      console.error("Timed out waiting for fixture release");
      process.exitCode = 1;
    }
  }, 50);
`;

async function runnerFixture(script, { missingCwd = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "harness-runner-test-"));
  // Encode the fixture script as data rather than interpolate JS into a shell.
  const command = `"${process.execPath}" -e "eval(Buffer.from('${Buffer.from(script).toString("base64")}','base64').toString())"`;
  await writeFile(
    join(dir, "request.json"),
    JSON.stringify({
      command,
      shell: process.platform === "win32" ? "cmd" : "bash",
      cwd: missingCwd ? join(dir, "missing") : dir,
    }),
  );
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL("../src/core/command-watch-runner.mjs", import.meta.url),
      ),
      dir,
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  const exited = once(child, "exit");
  const release = () => writeFile(join(dir, releaseFile), "");
  return {
    dir,
    watch: { statusDir: dir },
    release,
    async close() {
      await release();
      const finished = await Promise.race([
        exited.then(() => true),
        delay(5000, false, { ref: false }),
      ]);
      if (!finished) child.kill();
      await exited;
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("the real runner publishes bounded output before exit and preserves the final code and capture", async () => {
  const f = await runnerFixture(
    `process.stdout.write("HEAD" + "x".repeat(250000) + "TAIL");
     ${afterRelease('process.stderr.write("END"); process.exitCode = 7;')}`,
  );
  try {
    const live = await until(
      () => readCommandResult(f.watch),
      (r) => r.done || r.output?.endsWith("TAIL"),
    );
    assert.equal(live.done, false, "the runner exited before publishing live output");
    assert.ok(live.output.length <= 8000);
    assert.ok(live.lastOutputAt <= live.heartbeatAt);
    await f.release();
    const result = await until(
      () => readCommandResult(f.watch),
      (r) => r.done,
    );
    assert.equal(result.exitCode, 7);
    assert.ok(result.output.startsWith("HEAD"));
    assert.ok(result.output.endsWith("END"));
    assert.ok(result.output.length < 201000);
  } finally {
    await f.close();
  }
});

test("a shell spawn failure produces a durable failed result", async () => {
  const f = await runnerFixture("process.exit(0)", { missingCwd: true });
  try {
    const result = await until(
      () => readCommandResult(f.watch),
      (r) => r.done,
    );
    assert.equal(result.exitCode, 1);
    assert.match(result.output, /ENOENT/);
  } finally {
    await f.close();
  }
});

test("a shell exit is reported even while a descendant holds inherited output pipes", async () => {
  const marker = "descendant.done";
  const descendant = afterRelease(`require("node:fs").writeFileSync("${marker}", "done");`);
  const script = `const child=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'inherit',windowsHide:true,detached:true});child.on('spawn',()=>setTimeout(()=>process.exit(0),100))`;
  const f = await runnerFixture(script);
  try {
    const result = await until(
      () => readCommandResult(f.watch),
      (r) => r.done,
    );
    assert.equal(result.exitCode, 0);
    await assert.rejects(readFile(join(f.dir, marker)), { code: "ENOENT" });
  } finally {
    // Release the descendant only after observing the shell's result.
    try {
      await f.release();
      await until(
        () => readFile(join(f.dir, marker)).catch(() => null),
        Boolean,
      );
    } finally {
      await f.close();
    }
  }
});

test("legacy heartbeat records remain readable and corrupt final results are surfaced", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harness-legacy-runner-"));
  try {
    await writeFile(join(dir, "heartbeat.json"), JSON.stringify({ at: 1234 }));
    assert.equal((await readProgress({ statusDir: dir })).heartbeatAt, 1234);
    await writeFile(join(dir, "result.json"), "{broken");
    await assert.rejects(readCommandResult({ statusDir: dir }), SyntaxError);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
