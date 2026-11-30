import test from "node:test";
import assert from "node:assert/strict";
import {
  raisePercent,
  reloadPercent,
  restartPercent,
  stepPercents,
} from "../src/ui/restart-steps.mjs";

test("restart percent follows the old host stopping and the new one starting", () => {
  const old = { instanceId: "old" };
  assert.equal(restartPercent({ reachable: true, instanceId: "old", ready: true }, old), 0);
  assert.equal(restartPercent({ reachable: false }, old), 30);
  assert.equal(restartPercent({ reachable: true, instanceId: "new", ready: false }, old), 60);
  assert.equal(restartPercent({ reachable: true, instanceId: "new", ready: true, acceptingWork: false }, old), 85);
  // Without the old instance, only an answer after an outage counts as new.
  assert.equal(restartPercent({ reachable: true, instanceId: "x", ready: true }, {}), 0);
  assert.equal(restartPercent({ reachable: true, instanceId: "x", ready: false }, { sawDown: true }), 60);
});

test("reload percent counts finished units, and no units is not progress", () => {
  assert.equal(reloadPercent(0, 0), 0);
  assert.equal(reloadPercent(1, 4), 25);
  assert.equal(reloadPercent(2, 3), 67);
  assert.equal(reloadPercent(5, 4), 100);
});

test("steps before the active one are complete, later ones pending, and readings never drop", () => {
  assert.deepEqual(stepPercents("backup", { backup: 40, restart: 50 }), { backup: 40, restart: 0, reload: 0 });
  assert.deepEqual(stepPercents("restart", { restart: 30 }), { backup: 100, restart: 30, reload: 0 });
  assert.deepEqual(stepPercents("reload", {}), { backup: 100, restart: 100, reload: 0 });
  const saved = { restart: 60 };
  assert.equal(raisePercent(saved, "restart", 30), saved);
  assert.deepEqual(raisePercent(saved, "restart", 85), { restart: 85 });
  assert.deepEqual(raisePercent(undefined, "backup", 120), { backup: 100 });
});
