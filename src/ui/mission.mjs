import { chatMarker } from "./status.mjs";
import { liveWatch } from "./watch-order.mjs";

export const labels = {
  running: "Working",
  "needs-you": "Needs you",
  watching: "Watching",
  unlanded: "Unlanded",
  failed: "Failed",
};
const priority = [
  "needs-you",
  "running",
  "watching",
  "unlanded",
  "failed",
  "idle",
];
const day = 86400000;

function flags(chat, extra) {
  const marker = chatMarker(chat);
  return {
    "needs-you":
      ["owner", "approval", "usage"].includes(marker) ||
      !!extra.approvals?.length,
    running: marker === "running",
    watching: !!chat.watching || !!extra.watches?.some(liveWatch),
    unlanded: extra.worktree?.ahead > 0,
    failed: ["failed", "interrupted"].includes(chat.status),
  };
}

export function missionState(chat, extra = {}) {
  const matches = flags(chat, extra);
  return priority.find((key) => matches[key]) ?? "idle";
}

export function missionList(
  conversations,
  extras,
  projects,
  { filters = [], project = "", older = false, now = Date.now() } = {},
) {
  const counts = Object.fromEntries(Object.keys(labels).map((k) => [k, 0]));
  const names = new Map(
    projects.map((p) => [p.id, p.scratch ? "No folder" : p.name]),
  );
  const choices = new Map(),
    groups = new Map();
  for (const chat of conversations) {
    if (chat.archived_at) continue;
    const extra = extras[chat.id] ?? {};
    const matches = flags(chat, extra);
    const recent = Date.parse(chat.updated_at) >= now - day;
    const watches = (extra.watches ?? []).filter(
      (w) => liveWatch(w) || Date.parse(w.resultAt) >= now - day,
    );
    if (
      !older &&
      !recent &&
      !matches.running &&
      !matches["needs-you"] &&
      !matches.watching &&
      !matches.unlanded &&
      !watches.length
    )
      continue;
    const id = chat.project_id,
      name = names.get(id) ?? "No folder";
    choices.set(id, name);
    if (project && project !== id) continue;
    for (const key of Object.keys(counts)) if (matches[key]) counts[key]++;
    if (filters.length && !filters.some((f) => matches[f])) continue;
    const group = groups.get(id) ?? { id, name, needs: 0, chats: [] };
    if (matches["needs-you"]) group.needs++;
    group.chats.push({
      chat,
      extra: { ...extra, watches },
      state: missionState(chat, extra),
    });
    groups.set(id, group);
  }
  for (const group of groups.values())
    group.chats.sort(
      (a, b) =>
        priority.indexOf(a.state) - priority.indexOf(b.state) ||
        b.chat.updated_at.localeCompare(a.chat.updated_at),
    );
  return {
    counts,
    choices: [...choices].sort((a, b) => a[1].localeCompare(b[1])),
    groups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export function watchChip(w) {
  const kind =
    { ci: "CI", pr: "PR", timer: "Timer", file: "File", command: "Command" }[
      w.kind
    ] ?? w.kind;
  const target = w.pr
    ? "#" + w.pr
    : (w.commit?.slice(0, 7) ?? w.command ?? w.path?.split(/[\\/]/).pop());
  if (w.kind === "timer" && liveWatch(w) && w.nextCheckAt)
    return (
      "Timer " +
      new Date(w.nextCheckAt).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      })
    );
  return [kind, target, w.status === "success" ? "✓" : w.status]
    .filter(Boolean)
    .join(" ");
}

export function nowLine(chat, extra) {
  const pause = Object.values(chat.sessions ?? {}).find(
    (s) => s?.goal?.status === "owner",
  )?.goal.ownerPause;
  return (
    extra.approvals?.[0]?.title ||
    (chat.owner_pause && pause?.statement) ||
    (chat.usage_stopped_at && chat.usage_stopped_reason) ||
    extra.run?.step ||
    extra.request
  );
}
