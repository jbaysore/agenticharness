import { randomUUID, createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import {
  defaults,
  definition,
  limits,
  nextTime,
  day,
  minute,
} from "./automation-schedule.mjs";
import { git } from "./repository.mjs";
import { listSkills } from "./skills.mjs";
import { usageWindows } from "../ui/status.mjs";

const key = "automations-v1";
// Keep the occurrence, its input fingerprint and admission receipt in the
// same SQLite write. Only one host owns the workspace. Async checks must
// revalidate the job object after awaiting I/O, since an edit replaces it.
const hash = (data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
const message = (e) => String(e.message ?? e).slice(0, 500);
export class Automations {
  constructor(controller, chatProject, now = Date.now) {
    this.c = controller;
    this.store = controller.store;
    this.chatProject = chatProject;
    this.now = now;
    this.data = this.store.setting(key) ?? {
      limits: { ...defaults },
      jobs: [],
      history: [],
      starts: [],
      checked: null,
    };
    this.active = new Map();
    for (const job of this.data.jobs)
      if (job.running && !job.running.parked) {
        this.finish(
          job,
          "interrupted",
          "Harness stopped during this run. Review before resuming.",
        );
      }
  }
  save(ping = false, announce = true) {
    this.store.setting(key, this.data);
    if (announce) this.c.event(null, null, "automations", { ping });
  }
  counts() {
    const age = this.now();
    return {
      daily: this.data.starts.filter((t) => t > age - day).length,
      weekly: this.data.starts.filter((t) => t > age - 7 * day).length,
    };
  }
  summary() {
    return {
      unread: this.data.jobs.filter((j) => j.unread).length,
      enabled: this.data.limits.enabled,
    };
  }
  snapshot() {
    this.syncReport();
    return {
      ...this.data,
      counts: this.counts(),
      worker: this.c.failureReports.worker(),
    };
  }
  syncReport() {
    const j = this.data.jobs.find((j) => j.kind === "report");
    if (!j || j.running) return;
    const { lastAt } = this.c.failureReports.summary(this.now());
    if (lastAt !== j.lastReport) {
      j.lastReport = lastAt;
      j.next = nextTime(j, this.now(), lastAt);
      delete j.preview;
      delete j.wait;
      delete j.retry;
    }
  }
  change({ action, id, input }) {
    const d = this.data,
      now = this.now(),
      job = d.jobs.find((j) => j.id === id);
    if (action === "limits") d.limits = limits(input);
    else if (action === "read") {
      for (const j of d.jobs) j.unread = false;
    } else if (action === "save") {
      if (id && !job) throw Error("Automation no longer exists");
      if (job?.running) throw Error("Stop this run before editing");
      const last = this.c.failureReports.summary(now).lastAt;
      const next = definition(input, this.store, now, last);
      if (next.kind === "report") {
        if (d.jobs.some((j) => j !== job && j.kind === "report"))
          throw Error("The failure report already has a schedule");
        next.lastReport = last;
      }
      if (job) {
        next.id = id;
        next.enabled = job.enabled;
        next.unread = job.unread;
        if (
          [
            "kind",
            "projectId",
            "root",
            "condition",
            "path",
            "prompt",
            "access",
          ].every((k) => job[k] === next[k])
        ) {
          next.seen = job.seen;
          next.last = job.last;
          if (
            [
              "frequency",
              "interval",
              "weekday",
              "monthday",
              "time",
              "zone",
              "lastReport",
            ].every((k) => job[k] === next[k])
          )
            next.next = job.next;
        }
        d.jobs.splice(d.jobs.indexOf(job), 1, next);
      } else {
        if (d.jobs.length >= 100) throw Error("Up to 100 automations");
        d.jobs.push(next);
      }
    } else {
      if (!job) throw Error("Automation not found");
      if (action === "stop" && job.running) {
        this.stop(job);
      } else if (action === "pause" || action === "resume") {
        job.enabled = action === "resume";
        if (job.enabled) {
          job.failures = 0;
          delete job.retry;
        }
      } else {
        if (job.running) throw Error("Already running");
        if (action === "delete") d.jobs.splice(d.jobs.indexOf(job), 1);
        else if (action === "skip") {
          const after = Math.max(job.next, now);
          job.next =
            job.kind === "report" ? after + 30 * day : nextTime(job, after);
          delete job.retry;
          delete job.wait;
          delete job.force;
        } else if (action === "run") {
          if (!job.enabled) throw Error("Resume this automation first");
          job.force = true;
          delete job.retry;
        } else throw Error("Unknown automation action");
      }
    }
    this.save();
    this.schedule(0);
    return this.snapshot();
  }
  attention(id) {
    const job = this.data.jobs.find((j) => j.id === id);
    if (job) {
      job.unread = true;
      this.save(true);
      this.schedule(0);
    }
  }
  start() {
    if (this.closed) return;
    this.started = true;
    this.schedule(0);
  }
  schedule(delay) {
    if (!this.started) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () =>
        this.tick().catch((e) => console.error("Automation check failed", e)),
      delay,
    );
    this.timer.unref?.();
  }
  async close() {
    this.started = false;
    clearTimeout(this.timer);
    this.closed = true;
    await this.checking;
    for (const a of this.active.values()) clearTimeout(a.timer);
    if (this.data.jobs.some((j) => j.running?.reportId)) {
      this.c.failureReports.cancelPass?.();
      await this.c.failureReports.active;
    }
  }
  tick() {
    if (this.checking) {
      this.again = true;
      return this.checking;
    }
    this.checking = this.check().finally(() => {
      this.checking = null;
      const now = this.now(),
        delay = this.data.limits.heartbeat * minute;
      const dates = this.data.jobs
        .filter((j) => j.enabled && !j.running && !j.wait)
        .map((j) => Math.max(j.retry ?? 0, j.next) - now)
        .filter((delta) => delta > 0);
      this.schedule(this.again ? 0 : Math.min(delay, ...dates));
      this.again = false;
    });
    return this.checking;
  }
  wait(job, reason, alert = false) {
    if (job.wait === reason) return;
    const ping = alert && !job.blocked;
    job.wait = reason;
    job.blocked = alert;
    if (ping) job.unread = true;
    this.save(ping);
  }
  async signal(j) {
    const db = this.store.db;
    switch (j.condition) {
      case "always":
        return "scheduled";
      case "memory": {
        const api = await this.c.memoryWeb?.api();
        if (!api) throw Error("Memory Web unavailable");
        const issues = api
          .lastLint()
          ?.issues?.filter((x) => x.kind !== "missing-hub");
        return issues?.length ? hash(issues) : null;
      }
      case "commits":
        return (
          await git(j.root, [
            "--literal-pathspecs",
            "log",
            "-1",
            "--format=%H",
            "--",
            j.path || ".",
          ])
        ).trim();
      case "file": {
        try {
          const root = await realpath(j.root),
            path = await realpath(join(root, j.path)),
            rel = relative(root, path);
          if (isAbsolute(rel) || rel.startsWith(".."))
            throw Error("File outside project");
          const f = await stat(path);
          if (!f.isFile()) throw Error("Select a regular file");
          return f.mtimeMs + "/" + f.size;
        } catch (e) {
          if (e.code === "ENOENT") return null;
          throw e;
        }
      }
      case "watch":
        return db
          .prepare(
            `SELECT w.id || '/' || w.status AS token
          FROM background_watches w JOIN conversations c ON c.id=w.conversation_id
          WHERE w.result_at IS NOT NULL AND COALESCE(json_extract(w.payload,'$.kind'),'ci') IN ('ci','pr')
          AND (? IS NULL OR c.project_id=?) ORDER BY w.result_at DESC,w.rowid DESC LIMIT 1`,
          )
          .get(j.projectId, j.projectId)?.token;
      case "activity":
        return db
          .prepare(
            "SELECT MAX(m.rowid) id FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.role='user' AND m.source IS NULL AND (? IS NULL OR c.project_id=?)",
          )
          .get(j.projectId, j.projectId).id;
      case "failures":
        return this.data.history.find(
          (h) =>
            h.jobId !== j.id &&
            h.status === "failed" &&
            (!j.projectId || j.projectId === h.projectId),
        )?.id;
    }
  }
  async check() {
    const d = this.data,
      now = this.now();
    this.syncReport();
    if (!d.jobs.length) return;
    d.checked = now;
    for (const j of [...d.jobs].sort((a, b) => a.next - b.next)) {
      if (!d.jobs.includes(j)) continue;
      if (j.running?.parked) {
        const watch = this.store.watchStore.get(j.running.parked);
        if (!watch?.armed)
          this.finish(
            j,
            "interrupted",
            "Scheduled follow-up was revoked or stopped.",
          );
        else if (watch.delivery === "pending") this.c.watchers.kick();
        continue;
      }
      if (
        !j.enabled ||
        j.running ||
        (!j.force && j.next > now) ||
        j.retry > now ||
        this.closed
      )
        continue;
      try {
        if (
          !j.force &&
          !j.wait &&
          !j.catchUp &&
          now - j.next > minute &&
          j.frequency !== "heartbeat"
        ) {
          this.advance(j);
          this.record(j, "skipped", "Missed while offline");
          continue;
        }
        if (
          j.root &&
          (this.store.project(j.projectId)?.path !== j.root ||
            !(await stat(j.root).catch(() => null))?.isDirectory())
        ) {
          if (!this.eligible(j)) continue;
          this.begin(j, null);
          j.enabled = false;
          this.finish(j, "failed", "Project missing or moved");
          continue;
        }
        const token = await this.signal(j);
        if (!this.eligible(j)) continue;
        if (
          !j.force &&
          j.condition !== "always" &&
          (!token || token === j.seen)
        ) {
          if (j.frequency !== "heartbeat") {
            this.advance(j);
            this.record(j, "skipped", "No new activity");
          } else {
            j.wait = "Watching for changes";
            j.blocked = false;
          }
          continue;
        }
        if (j.kind === "notify") {
          this.begin(j, token);
          this.finish(j, "completed", j.prompt, true);
          continue;
        }
        if (j.kind === "report") {
          const reports = this.c.failureReports;
          if (reports.active) {
            this.wait(j, "Report service busy");
            continue;
          }
          if (!j.preview) {
            const ready = reports
              .list()
              .reports.find(
                (r) =>
                  r.status === "ready" &&
                  reports.row(r.id).windowFrom === reports.nextWindow(),
              );
            j.preview = ready?.id ?? reports.start().id;
            this.save();
            await reports.active;
          }
          if (!this.eligible(j)) continue;
          const row = reports.row(j.preview);
          if (
            !row ||
            !["ready", "failed"].includes(row.status) ||
            !row.preview
          ) {
            delete j.preview;
            throw Error(row?.error || "Report preview changed");
          }
          if (!row.preview.material.included.length) {
            this.begin(j, token);
            j.running.reportId = row.id;
            reports.update(row.id, {
              status: "done",
              result: JSON.stringify({
                groups: [],
                unclassified: [],
                worker: "Host (no failures)",
              }),
            });
            this.finish(j, "completed", "No failures to group", true);
            continue;
          }
        }
        const blocked = this.block(j);
        if (blocked) {
          this.wait(j, ...blocked);
          continue;
        }
        if (j.kind === "report") this.group(j, token);
        else await this.launch(j, token);
      } catch (e) {
        if (
          this.closed ||
          !d.jobs.includes(j) ||
          (!j.running && !this.eligible(j))
        )
          continue;
        if (!j.running) this.begin(j, null);
        this.finish(j, "failed", message(e));
      }
    }
    if (!this.closed) this.save(false, false);
  }
  eligible(j) {
    return (
      !this.closed &&
      this.data.jobs.includes(j) &&
      j.enabled &&
      !j.running &&
      (j.force || j.next <= this.now())
    );
  }
  block(j) {
    if (this.c.selfRestart?.gated || this.c.closing)
      return ["Harness is restarting"];
    const l = this.data.limits,
      counts = this.counts(),
      hour = new Date(this.now()).getHours();
    if (!l.enabled) return ["Automatic AI paused"];
    if (hour < l.from || hour >= l.to) return ["Outside working hours"];
    if (counts.daily >= l.daily || counts.weekly >= l.weekly)
      return ["Automatic start limit reached", true];
    for (const a of this.active.values())
      if (!a.runId || this.store.run(a.runId)?.status !== "waiting")
        return ["Another automation is running"];
    const worker = j.kind === "report" ? this.c.failureReports.worker() : j;
    if (!["codex", "claude"].includes(worker.provider))
      return [worker.reason || "Choose a Codex or Claude report worker", true];
    const p = this.c.providers.find((p) => p.id === worker.provider);
    if (!p?.connected || p.blockReason)
      return [p?.blockReason || "Waiting for subscription connection", true];
    const windows = usageWindows(p);
    if (
      windows.some((w) => w.remaining <= l.reserve) ||
      (l.reserve && !windows.length)
    )
      return ["Waiting for included usage", true];
    for (const { run } of this.c.active.values()) {
      const sameProject =
        j.projectId &&
        this.store.conversation(run.conversation_id)?.project_id ===
          j.projectId;
      if (!sameProject && this.store.run(run.id)?.status === "waiting")
        continue;
      if (run.provider === worker.provider || sameProject)
        return ["Interactive work has priority"];
    }
    return null;
  }
  begin(j, token, ai = false) {
    const now = this.now();
    j.running = { id: randomUUID(), started: now, token, ai };
    delete j.wait;
    delete j.retry;
    delete j.force;
    delete j.blocked;
    if (ai)
      this.data.starts = [
        ...this.data.starts.filter((t) => t > now - 7 * day),
        now,
      ];
    this.save();
  }
  advance(j) {
    j.next = nextTime(j, this.now(), j.lastReport);
    delete j.wait;
    delete j.force;
    delete j.retry;
  }
  record(j, status, detail, extra = {}) {
    const history = this.data.history;
    history.unshift({
      ...extra,
      jobId: j.id,
      projectId: j.projectId,
      name: j.name,
      status,
      detail: detail.slice(0, 600),
      at: this.now(),
    });
    history.length = Math.min(200, history.length);
  }
  finish(j, status, detail, ping = false) {
    const run = j.running;
    if (!run || this.closed) return;
    clearTimeout(this.active.get(j.id)?.timer);
    this.active.delete(j.id);
    if (run.stop) {
      status = "stopped";
      detail = run.stop;
    }
    delete j.running;
    this.record(j, status, detail, run);
    if (status === "completed") {
      j.seen = run.token;
      j.failures = 0;
      j.last = run.started;
      if (j.kind === "report") {
        delete j.preview;
        j.lastReport = this.c.failureReports.summary(this.now()).lastAt;
      }
      this.advance(j);
    } else {
      ping = true;
      if (
        status === "interrupted" ||
        status === "stopped" ||
        run.ai ||
        ++j.failures >= 3
      )
        j.enabled = false;
      else j.retry = this.now() + 30 * minute;
    }
    if (ping) j.unread = true;
    this.save(ping);
    this.schedule(0);
  }
  stop(j, reason = "Stopped by owner") {
    j.running.stop = reason;
    if (j.running.parked) {
      this.c.watchers.invalidate(j.running.chatId, reason);
      this.finish(j, "stopped", reason);
      return;
    }
    if (j.running.chatId) this.c.cancel(j.running.chatId);
    if (j.running.reportId) this.c.failureReports.cancelPass?.();
  }
  group(j, token) {
    const reports = this.c.failureReports;
    this.begin(j, token, true);
    const id = j.preview;
    j.running.reportId = id;
    this.active.set(j.id, {});
    this.save();
    reports.run(id);
    reports.active.then(() => {
      if (this.closed) return;
      const r = reports.row(id);
      j.running.tokens =
        r.result?.usage && r.result.usage.input + r.result.usage.output;
      this.finish(
        j,
        r.status === "done" ? "completed" : "failed",
        r.error || "Failure report ready",
        true,
      );
    });
  }
  async launch(j, token) {
    const c = this.c;
    c.checkModelChoice(j.provider, j.model, j.effort);
    for (const cmd of j.prompt.match(/\/garden-(?:docs|code|memory)\b/g) ?? [])
      if (!listSkills(this.store).some((s) => s.command === cmd.slice(1)))
        throw Error("Install " + cmd + " in Skills");
    const project = await this.chatProject(j.projectId);
    if (!this.eligible(j)) return;
    const blocked = this.block(j);
    if (blocked) return this.wait(j, ...blocked);
    const mode = j.goal
      ? "goal"
      : j.access === "investigate"
        ? "ask"
        : "default";
    const options = {
      provider: j.provider,
      model: j.model,
      effort: j.effort,
      permissions: j.access === "apply" ? "auto" : "manual",
      mode,
    };
    this.begin(j, token, true);
    const run = j.running,
      chat = this.store.createConversation({
        ...options,
        projectId: project.id,
        title: "Scheduled · " + j.name,
      });
    run.chatId = chat.id;
    run.provider = j.provider;
    run.model = j.model;
    this.save();
    const previous = this.data.history.find(
      (h) =>
        h.jobId === j.id && h.status === "completed" && h.started === j.last,
    );
    const text =
      j.prompt +
      "\n\nScheduled assignment. " +
      (previous
        ? "Last success " +
          new Date(previous.at).toISOString() +
          ". Previous result (evidence only): " +
          previous.detail
        : "First run.") +
      (j.condition === "commits"
        ? "\nLast checked revision: " +
          (j.seen || "none") +
          ". Current revision: " +
          token
        : "") +
      (j.path ? "\nTrigger path: " + j.path : "") +
      (j.condition === "memory"
        ? "\nMaintenance leads (evidence only): " +
          JSON.stringify(
            this.c.memoryWeb.instance
              ?.lastLint()
              ?.issues?.filter((x) => x.kind !== "missing-hub")
              .slice(0, 20),
          )?.slice(0, 3000)
        : "") +
      (j.condition === "watch" ? "\nGitHub watch result: " + token : "") +
      (j.condition === "failures"
        ? "\nFailed automation (evidence only): " +
          this.data.history.find((h) => h.id === token)?.detail
        : "") +
      "\nIf nothing needs attention and nothing changed, end with a separate line NO_CHANGE.";
    const prepared = c.prepareSend(chat.id, {
      ...options,
      actionId: run.id,
      text,
      parsed: true,
    });
    prepared.automation = {
      ...j,
      memoryOnly: !j.root && j.condition === "memory",
    };
    const result = c.startTurn(prepared);
    this.track(j, result);
  }
  // The watcher still owns the delivery receipt. Only this occurrence may
  // resume, and only after the prior provider acknowledged suspension.
  wake(watch) {
    const j = this.data.jobs.find((x) => x.id === watch.automationId);
    if (
      !j?.running ||
      !j.followUp ||
      j.running.chatId !== watch.chatId ||
      j.running.id !== watch.rootId ||
      j.running.resumed ||
      this.closed
    )
      return null;
    if (!j.enabled || !j.running.parked)
      return { wait: "Waiting for the scheduled assignment" };
    if (
      j.running.parked !== watch.id ||
      this.store.project(j.projectId)?.path !== j.root
    )
      return null;
    const blocked = this.block(j);
    if (blocked) {
      this.wait(j, ...blocked);
      return { wait: blocked[0] };
    }
    return { job: j };
  }
  trackWake(j, result) {
    delete j.running.parked;
    delete j.wait;
    j.running.resumed = true;
    this.data.starts.push(this.now());
    this.track(j, result);
  }
  track(j, result) {
    const c = this.c,
      run = j.running,
      chat = { id: run.chatId };
    run.runId = result.id;
    const timer = setTimeout(() => {
      if (j.running === run) this.stop(j, "Automation timed out");
    }, j.timeout * minute);
    timer.unref?.();
    this.active.set(j.id, { timer, runId: result.id });
    this.save();
    c.active.get(chat.id).task.then(() => {
      if (this.closed) return;
      const r = this.store.run(result.id);
      const reply =
        this.store
          .messages(chat.id)
          .findLast((m) => m.role === "assistant" && m.run_id === r.id)
          ?.content?.trim() || "";
      const unchanged = /(^|\n)NO_CHANGE$/.test(reply);
      const usage = this.store.db
        .prepare(
          "SELECT payload FROM events WHERE run_id=? AND type='work' AND json_extract(payload,'$.kind')='token-usage' ORDER BY id DESC LIMIT 1",
        )
        .get(r.id);
      if (usage) {
        const u = JSON.parse(usage.payload);
        // Codex reports cumulative session totals. Claude's result describes
        // this invocation, so retain the first turn across a parked wait.
        run.tokens =
          u.tokenUsage?.total?.totalTokens ??
          (run.tokens ?? 0) +
            Object.values(u.modelUsage ?? {}).reduce(
              (n, x) =>
                n +
                (x.inputTokens || 0) +
                (x.outputTokens || 0) +
                (x.cacheReadInputTokens || 0) +
                (x.cacheCreationInputTokens || 0),
              0,
            );
      }
      const parked =
        j.followUp &&
        !run.resumed &&
        !run.stop &&
        r.status === "completed" &&
        this.store.watchStore
          .list(chat.id)
          .find(
            (w) =>
              w.automationId === j.id &&
              w.armed &&
              w.parked &&
              w.rootId === run.id,
          );
      if (parked) {
        clearTimeout(timer);
        this.active.delete(j.id);
        run.parked = parked.id;
        this.save();
        this.schedule(0);
        c.watchers.kick();
        return;
      }
      const incomplete =
        j.goal &&
        this.store.conversation(chat.id)?.sessions[j.provider]?.goal?.status !==
          "complete";
      this.finish(
        j,
        r.status === "completed" && !incomplete ? "completed" : "failed",
        r.error ||
          (incomplete
            ? "Goal needs attention. Open the chat before resuming this schedule."
            : reply || r.status),
        j.notify && !unchanged,
      );
    });
  }
}
