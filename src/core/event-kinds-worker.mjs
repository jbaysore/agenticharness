// Indexes older chat history in the background on its own connection, so the
// host's event loop never waits on those disk reads.
import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { backfillBatch, nextUncovered } from "./event-kinds.mjs";

const db = new DatabaseSync(workerData.path);
db.exec("PRAGMA busy_timeout=5000");
const first = [];
parentPort.on("message", (message) => {
  if (message?.prioritize) first.unshift(message.prioritize);
});
const started = performance.now();
let chats = 0,
  batches = 0;
try {
  for (;;) {
    const id = first.shift() ?? nextUncovered(db, workerData.cutover);
    if (!id) break;
    try {
      while (backfillBatch(db, workerData.cutover, id)) {
        batches++;
        await sleep(2);
        if (first.length && first[0] !== id) break;
      }
      chats++;
    } catch (error) {
      if (!/busy|locked/i.test(error.message)) throw error;
      first.unshift(id);
      await sleep(250);
    }
    await sleep(0);
  }
  parentPort.postMessage({
    done: true,
    chats,
    batches,
    ms: Math.round(performance.now() - started),
  });
} catch (error) {
  parentPort.postMessage({ error: error.message });
} finally {
  db.close();
}
