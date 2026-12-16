// Reads a window of history for the failure report on its own read-only
// connection, so the host's event loop never waits on the scan.
import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { mineFailures } from "./failure-mining.mjs";

const db = new DatabaseSync(workerData.path, { readOnly: true });
try {
  db.exec("PRAGMA busy_timeout=5000");
  parentPort.postMessage({ result: mineFailures(db, workerData.options) });
} catch (error) {
  parentPort.postMessage({ error: error.message });
} finally {
  db.close();
}
