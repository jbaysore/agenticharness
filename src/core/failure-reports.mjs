// The failure report: on demand, the host mines a window of history for
// failure moments (no model calls) and shows what one model pass would cost.
// Only when the owner runs it does one low-cost worker group the signatures
// into a taxonomy. A report never changes anything by itself.
import { Worker } from "node:worker_threads";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { mineFailures, reportMaterial, taxonomy } from "./failure-mining.mjs";
import { readRules, workerAvailability, workerName } from "./rules.mjs";

// The next report is due this long after the last finished one.
export const REPORT_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
const PASS_TIMEOUT_MS = 10 * 60 * 1000;

export class FailureReports {
  constructor(controller) {
    this.controller = controller;
    this.store = controller.store;
    this.db = controller.store.db;
    this.passTimeoutMs = PASS_TIMEOUT_MS;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS failure_reports(
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        window_from INTEGER NOT NULL,
        window_to INTEGER,
        preview TEXT,
        result TEXT,
        error TEXT
      );
    `);
    // A restart ends any pass that was under way; the preview stays, so it can be run again.
    this.db
      .prepare(
        "UPDATE failure_reports SET status=CASE WHEN preview IS NULL THEN 'failed' ELSE 'ready' END, error='Harness restarted before this finished.' WHERE status IN ('mining','running')",
      )
      .run();
    this.active = null;
  }
  row(id) {
    const row = this.db
      .prepare("SELECT * FROM failure_reports WHERE id=?")
      .get(id);
    if (!row) return null;
    return {
      id: row.id,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      windowFrom: row.window_from,
      windowTo: row.window_to,
      preview: row.preview ? JSON.parse(row.preview) : null,
      result: row.result ? JSON.parse(row.result) : null,
      error: row.error,
    };
  }
  update(id, fields) {
    const sets = Object.keys(fields);
    this.db
      .prepare(
        `UPDATE failure_reports SET ${sets.map((k) => k + "=?").join(",")}, updated_at=? WHERE id=?`,
      )
      .run(...sets.map((k) => fields[k]), this.store.now(), id);
  }
  // Each report covers what came after the last finished one.
  nextWindow() {
    return (
      this.db
        .prepare(
          "SELECT MAX(window_to) AS id FROM failure_reports WHERE status='done'",
        )
        .get().id ?? 0
    );
  }
  summary(now = Date.now()) {
    const last = this.db
      .prepare(
        "SELECT created_at FROM failure_reports WHERE status='done' ORDER BY created_at DESC LIMIT 1",
      )
      .get()?.created_at;
    return {
      lastAt: last ?? null,
      due: !last || now - Date.parse(last) >= REPORT_INTERVAL_MS,
      busy: !!this.active,
    };
  }
  list() {
    // A preview holds every signature with its examples (hundreds of KB), so
    // SQLite picks out the few fields the list shows instead of parsing it here.
    const rows = this.db
      .prepare(
        `SELECT id, status, created_at AS createdAt, error,
           json_extract(preview,'$.window') AS window,
           json_extract(preview,'$.totals') AS totals,
           json_array_length(result,'$.groups') AS groups
         FROM failure_reports ORDER BY created_at DESC LIMIT 20`,
      )
      .all();
    return {
      ...this.summary(),
      worker: this.worker(),
      reports: rows.map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: r.createdAt,
        window: r.window ? JSON.parse(r.window) : null,
        totals: r.totals ? JSON.parse(r.totals) : null,
        groups: r.groups ?? null,
        error: r.error,
      })),
    };
  }
  // The first configured delegation worker that can run now.
  worker() {
    const providers = this.controller.providers ?? [],
      workers = readRules(this.store).delegate.workers;
    if (!workers.length)
      return {
        available: false,
        reason: "No low-cost worker is set. Add one under Agent rules.",
      };
    const reasons = [];
    for (const worker of workers) {
      const { available, reason } = workerAvailability(worker, providers),
        name = workerName(worker, providers);
      if (available) return { ...worker, name, available: true, reason: null };
      reasons.push(`${name}: ${reason}`);
    }
    return { available: false, reason: reasons.join(" ") };
  }
  busy() {
    if (this.active)
      throw new Error("A failure report is already being prepared.");
  }
  // Starts the host pass and returns the new report at once; it reads
  // "mining" until the preview is ready.
  start() {
    this.busy();
    const id = randomUUID(),
      now = this.store.now(),
      fromEvent = this.nextWindow();
    this.db
      .prepare(
        "INSERT INTO failure_reports(id,status,created_at,updated_at,window_from) VALUES(?,?,?,?,?)",
      )
      .run(id, "mining", now, now, fromEvent);
    // Older previews that never ran cover the same window and are only noise.
    this.db
      .prepare(
        "DELETE FROM failure_reports WHERE id<>? AND status IN ('ready','failed') AND result IS NULL",
      )
      .run(id);
    this.active = this.mine({ fromEvent })
      .then((mined) => {
        const material = reportMaterial(mined.signatures);
        const { task, ...budget } = material;
        this.update(id, {
          status: "ready",
          window_to: mined.window.toEvent,
          preview: JSON.stringify({ ...mined, material: budget }),
          error: null,
        });
      })
      .catch((error) =>
        this.update(id, { status: "failed", error: error.message }),
      )
      .finally(() => (this.active = null));
    return this.row(id);
  }
  mine(options) {
    if (this.store.path === ":memory:")
      return Promise.resolve().then(() => mineFailures(this.db, options));
    return new Promise((resolve, reject) => {
      const worker = new Worker(
        new URL("./failure-mining-worker.mjs", import.meta.url),
        {
          workerData: { path: this.store.path, options },
        },
      );
      worker.once("message", (message) =>
        message.error
          ? reject(new Error(message.error))
          : resolve(message.result),
      );
      worker.once("error", reject);
      worker.once(
        "exit",
        (code) =>
          code && reject(new Error("The history scan stopped unexpectedly.")),
      );
    });
  }
  // Runs the one model pass the owner confirmed. Returns at once; the report
  // reads "running" until the worker answers.
  run(id) {
    this.busy();
    const report = this.row(id);
    if (!report) throw new Error("Report not found");
    if (!report.preview || !["ready", "failed"].includes(report.status))
      throw new Error("This report has no preview to run.");
    if (!report.preview.material.included.length)
      throw new Error(
        "No failure moments were found, so there is nothing to group.",
      );
    const worker = this.worker();
    if (!worker.available) throw new Error(worker.reason);
    this.update(id, { status: "running", error: null });
    const { signatures, material } = report.preview;
    const { task } = reportMaterial(signatures);
    const limit = new AbortController(),
      timer = setTimeout(() => limit.abort(), this.passTimeoutMs);
    this.cancelPass = () => limit.abort();
    this.active = this.controller.workers[worker.provider]({
      cwd:
        this.store.path === ":memory:"
          ? process.cwd()
          : dirname(this.store.path),
      model: worker.model,
      effort: worker.effort,
      task,
      mode: "inline",
      signal: limit.signal,
    })
      .then((answer) => {
        const grouped = taxonomy(answer.text, signatures, material.included);
        this.update(id, {
          status: "done",
          result: JSON.stringify({
            ...grouped,
            worker: worker.name,
            usage: answer.usage ?? null,
          }),
          error: null,
        });
      })
      .catch((error) =>
        this.update(id, {
          status: "failed",
          error: limit.signal.aborted
            ? `${worker.name} did not answer within ${Math.round(this.passTimeoutMs / 60000)} minutes.`
            : `${worker.name}: ${error.message}`,
        }),
      )
      .finally(() => {
        this.cancelPass = null;
        clearTimeout(timer);
        this.active = null;
      });
    return this.row(id);
  }
}
