import test from "node:test";
import assert from "node:assert/strict";
import { compareVersions } from "../src/core/executables.mjs";
import { codexAppResources } from "../src/security/environment.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const v = (text) => text.match(/(\d+)\.(\d+)\.(\d+)(-\S+)?/);

test("the newest Codex release outranks a stale app copy", () => {
  assert.ok(compareVersions(v("codex-cli 0.177.1"), v("codex-cli 0.167.0-alpha.3.2")) > 0);
  assert.ok(compareVersions(v("0.10.0"), v("0.9.9")) > 0);
  assert.ok(compareVersions(v("0.177.1-alpha.1"), v("0.177.1")) < 0);
  assert.equal(compareVersions(v("0.177.1"), v("0.177.1")), 0);
  assert.ok(compareVersions(v("0.1.0"), null) > 0);
  assert.ok(compareVersions(null, v("0.1.0")) < 0);
});

test("the host finds the Codex CLI inside the newest app package without PATH", () => {
  const root = mkdtempSync(join(tmpdir(), "codex-app-"));
  for (const version of ["26.1101.1.0", "26.1209.4107.0"]) {
    const resources = join(root, "WindowsApps", `OpenAI.Codex_${version}_x64__2p2nqsd0c76g0`, "app", "resources");
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(resources, "codex.exe"), "");
  }
  assert.equal(
    codexAppResources({ ProgramFiles: root }, "codex.exe"),
    join(root, "WindowsApps", "OpenAI.Codex_26.1209.4107.0_x64__2p2nqsd0c76g0", "app", "resources"),
  );
  rmSync(root, { recursive: true, force: true });
});
