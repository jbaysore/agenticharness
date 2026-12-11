import test from "node:test";
import assert from "node:assert/strict";
import { compareVersions } from "../src/core/executables.mjs";

const v = (text) => text.match(/(\d+)\.(\d+)\.(\d+)(-\S+)?/);

test("the newest Codex release outranks a stale app copy", () => {
  assert.ok(compareVersions(v("codex-cli 0.177.1"), v("codex-cli 0.167.0-alpha.3.2")) > 0);
  assert.ok(compareVersions(v("0.10.0"), v("0.9.9")) > 0);
  assert.ok(compareVersions(v("0.177.1-alpha.1"), v("0.177.1")) < 0);
  assert.equal(compareVersions(v("0.177.1"), v("0.177.1")), 0);
  assert.ok(compareVersions(v("0.1.0"), null) > 0);
  assert.ok(compareVersions(null, v("0.1.0")) < 0);
});
