import { randomUUID } from "node:crypto";
import { REPORT_INTERVAL_MS } from "./failure-reports.mjs";

export const minute = 60000,
  day = 1440 * minute;
export const defaults = {
  enabled: true,
  heartbeat: 5,
  daily: 3,
  weekly: 10,
  reserve: 0,
  from: 0,
  to: 24,
};
function number(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max)
    throw Error("Expected a whole number between " + min + " and " + max);
  return value;
}
function choice(value, choices) {
  if (!choices.includes(value))
    throw Error("Choose one of " + choices.join(", "));
  return value;
}
export function limits(v) {
  const result = {
    enabled: v.enabled === true,
    heartbeat: number(v.heartbeat, 1, 1440),
    daily: number(v.daily, 1, 100),
    weekly: number(v.weekly, 1, 700),
    reserve: number(v.reserve, 0, 100),
    from: number(v.from, 0, 23),
    to: number(v.to, 1, 24),
  };
  if (result.from >= result.to) throw Error("End hour must follow start hour");
  return result;
}
function wall(zone) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  });
  return (ms) => {
    const p = Object.fromEntries(
      f.formatToParts(ms).map((x) => [x.type, +x.value]),
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  };
}
// Calendar jobs follow wall time. Use the first occurrence during a fold,
// and the first valid minute following a spring gap. Skip missing month days.
export function nextTime(job, now, lastReport) {
  if (job.kind === "report")
    return lastReport ? Date.parse(lastReport) + REPORT_INTERVAL_MS : now;
  if (job.frequency === "heartbeat") return now + job.interval * minute;
  if (job.frequency === "interval")
    return job.next && job.next <= now
      ? job.next +
          (1 + Math.floor((now - job.next) / (job.interval * minute))) *
            job.interval *
            minute
      : now + job.interval * minute;
  const local = wall(job.zone),
    here = local(now);
  const [h, m] = job.time.split(":").map(Number);
  for (
    let target = Math.floor(here / day) * day + (h * 60 + m) * minute;
    target < here + 65 * day;
    target += day
  ) {
    const date = new Date(target);
    if (job.frequency === "weekly" && date.getUTCDay() !== job.weekday)
      continue;
    if (job.frequency === "monthly" && date.getUTCDate() !== job.monthday)
      continue;
    const before = target - day,
      after = target + day;
    const guesses = [...new Set([before - local(before), after - local(after)])]
      .map((delta) => target + delta)
      .sort((a, b) => a - b);
    let at = guesses.find((t) => local(t) === target);
    if (at === undefined) {
      at = guesses.at(-1);
      while (local(at - minute) >= target) at -= minute;
    }
    if (at > now) return at;
  }
  throw Error("Cannot resolve next date");
}
export function definition(input, store, now, lastReport) {
  const v = { ...input },
    kind = choice(v.kind, ["agent", "notify", "report"]),
    report = kind === "report";
  const job = {
    id: randomUUID(),
    name: String(v.name ?? "")
      .trim()
      .slice(0, 100),
    kind,
    projectId: report ? null : v.projectId || null,
    prompt: report
      ? ""
      : String(v.prompt ?? "")
          .trim()
          .slice(0, 8000),
    condition: report
      ? "always"
      : choice(v.condition, [
          "always",
          "commits",
          "file",
          "memory",
          "activity",
          "failures",
          "watch",
        ]),
    path: String(v.path ?? "")
      .trim()
      .slice(0, 500),
    frequency: report
      ? "interval"
      : choice(v.frequency, [
          "heartbeat",
          "interval",
          "daily",
          "weekly",
          "monthly",
        ]),
    interval: report ? 43200 : number(v.interval ?? 1440, 1, 5256000),
    zone: String(v.zone || Intl.DateTimeFormat().resolvedOptions().timeZone),
    time: String(v.time ?? "09:00"),
    weekday: number(v.weekday ?? 0, 0, 6),
    monthday: number(v.monthday ?? 1, 1, 31),
    catchUp: v.catchUp !== false,
    notify: v.notify !== false,
    enabled: true,
    failures: 0,
  };
  if (!job.name || (!report && !job.prompt))
    throw Error("Enter a name and instructions");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(job.time)) throw Error("Choose a time");
  wall(job.zone);
  if (job.projectId) {
    const project = store.project(job.projectId);
    if (!project || project.scratch) throw Error("Select an existing project");
    job.root = project.path;
  }
  if (["commits", "file"].includes(job.condition) && !job.root)
    throw Error("Select a project for this condition");
  if (job.condition === "file" && !job.path) throw Error("Enter a file path");
  if (job.path && /(^|[\\/])\.\.([\\/]|$)|^[/\\]|:|\0/.test(job.path))
    throw Error("Use a project-relative path");
  if (job.frequency === "heartbeat" && job.condition === "always")
    throw Error("Pick a heartbeat condition");
  if (kind === "agent") {
    job.provider = choice(v.provider, ["codex", "claude"]);
    job.model = String(v.model || "");
    job.effort = v.effort ? String(v.effort) : null;
    if (!job.model) throw Error("Select a model");
    job.access = choice(v.access, ["investigate", "prepare", "apply"]);
    job.goal = v.goal === true;
    job.delegate =
      v.delegate === true &&
      job.access === "apply" &&
      !!job.root &&
      !job.prompt.includes("/garden-");
    job.followUp = v.followUp === true && job.access === "apply" && !!job.root;
    job.timeout = number(v.timeout ?? 30, 1, 240);
    if (job.goal && !job.root)
      throw Error("Choose a project for a scheduled Goal");
    if (job.goal && job.access !== "apply")
      throw Error("Goal requires Apply permission");
    if (job.access === "prepare" && (!job.root || job.provider !== "codex"))
      throw Error("Prepare requires a Codex project worktree");
    if (job.access === "apply" && !job.root && job.condition !== "memory")
      throw Error("Apply requires a project or Memory Web maintenance");
  }
  job.next =
    job.frequency === "heartbeat" ? now : nextTime(job, now, lastReport);
  return job;
}
