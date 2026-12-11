import test from "node:test";
import assert from "node:assert/strict";
import { placeWatches } from "../src/ui/watch-order.mjs";

const at = (s) => new Date(Date.UTC(2026, 10, 3, 12, 0, s)).toISOString();
const ms = (s) => Date.parse(at(s));

test("watch cards stay where the chat was when they were registered", () => {
  const messages = [
    { id: "u1", role: "user", created_at: at(0) },
    { id: "a1", role: "assistant", run_id: "r1", created_at: at(20) },
    { id: "a2", role: "assistant", run_id: "r1", created_at: at(35) },
    { id: "w1", role: "user", source: "watcher", created_at: at(40) },
    { id: "a3", role: "assistant", run_id: "r2", created_at: at(45) },
  ];
  const early = { id: "early", createdAt: ms(10) },
    middle = { id: "middle", createdAt: ms(25) },
    late = { id: "late", createdAt: ms(50) },
    first = { id: "first", createdAt: ms(-5) },
    undated = { id: "undated" };
  const placed = placeWatches(messages, [early, middle, late, first, undated]);
  assert.deepEqual(placed.get("u1"), [early]);
  assert.deepEqual(placed.get("a1"), [middle]);
  assert.deepEqual(placed.get("a3"), [late]);
  assert.deepEqual(placed.get(null), [first, undated]);
});

test("a watch still in progress stays at the end after later turns", () => {
  const messages = [
    { id: "u1", role: "user", created_at: at(0) },
    { id: "w1", role: "user", source: "watcher", created_at: at(30) },
  ];
  const running = { id: "running", status: "pending", createdAt: ms(10) },
    done = { id: "done", status: "success", createdAt: ms(10) };
  const placed = placeWatches(messages, [running, done]);
  assert.deepEqual(placed.get("u1"), [done]);
  assert.deepEqual(placed.get(null), [running]);
});
