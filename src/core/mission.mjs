import { existsSync } from "node:fs";
import { git } from "./repository.mjs";
import { buildSteps, presentTense } from "./steps.mjs";

// Mission control reads chat summaries from /api/state like the sidebar does.
// This adds what a summary leaves out: the live step, what a chat is asking,
// its watches and how many commits its worktree has not landed yet.
const DAY = 24 * 60 * 60 * 1000;
const watching = new Set(["registering", "pending", "settling", "retrying"]);
const firstLine = (text, max = 160) => {
  const line =
    String(text ?? "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  return line.length > max ? line.slice(0, max - 1) + "…" : line;
};

// The base can advance on landing while HEAD stays put. Invalidate on a
// new landing or turn transition, and periodically recheck external changes.
const aheadCache = new Map();
const AHEAD_FRESH_MS = 20_000;
export async function worktreeAhead(worktree, now = Date.now(), version = "") {
  if (!worktree?.path || !worktree.base || !existsSync(worktree.path))
    return null;
  const cached = aheadCache.get(worktree.path);
  if (
    cached?.base === worktree.base &&
    cached.version === version &&
    now - cached.at < AHEAD_FRESH_MS
  )
    return cached.ahead;
  const ahead = git(worktree.path, [
    "rev-list",
    "--count",
    `${worktree.base}..HEAD`,
  ]).then(
    (value) => Number(value.trim()),
    () => null,
  );
  aheadCache.set(worktree.path, {
    version,
    base: worktree.base,
    ahead,
    at: now,
  });
  return ahead;
}

async function limited(items, size, fn) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(size, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift());
    }),
  );
}

function approvalSummary(row) {
  const request = JSON.parse(row.request);
  return {
    kind: request.kind ?? "permission",
    title: firstLine(
      request.kind === "question"
        ? (request.questions?.[0]?.question ?? request.title)
        : request.title,
      140,
    ),
    createdAt: row.created_at,
  };
}

const publicWatch = (w) => ({
  id: w.id,
  kind: w.kind ?? "ci",
  status: w.status,
  repository: w.repository ?? null,
  commit: w.commit ?? null,
  pr: w.pr ?? null,
  url: w.url ?? null,
  reason: w.reason ?? null,
  createdAt: w.createdAt ?? null,
  resultAt: w.resultAt ?? null,
  nextCheckAt: w.nextCheckAt ?? null,
  expiresAt: w.expiresAt ?? null,
  command: w.kind === "command" ? firstLine(w.command ?? w.label, 60) : null,
  path: w.kind === "file" ? (w.path ?? null) : null,
});

// The step a running turn is on now: the newest one still going, else the
// newest one it finished.
function currentStep(db, runId) {
  const rows = db
    .prepare(
      "SELECT id,type,payload FROM events WHERE id IN (SELECT event_id FROM event_kinds WHERE run_id=? AND type='work' ORDER BY event_id DESC LIMIT 40) ORDER BY id DESC",
    )
    .all(runId)
    .reverse()
    .map((e) => ({ id: e.id, type: e.type, payload: JSON.parse(e.payload) }));
  const steps = buildSteps(rows),
    step =
      steps.findLast((s) => s.status === "running") ?? steps[steps.length - 1];
  return step?.target ? presentTense(step) : null;
}

export async function missionExtras(
  store,
  { older = false, now = Date.now() } = {},
) {
  const db = store.db,
    since = new Date(now - DAY).toISOString(),
    chats = store.conversations().filter((c) => !c.archived_at),
    runs = new Map(store.activeRuns().map((r) => [r.conversation_id, r])),
    approvals = new Map(),
    watches = new Map();
  for (const row of db
    .prepare(
      "SELECT conversation_id,request,created_at FROM approvals WHERE status='pending' ORDER BY created_at",
    )
    .all()) {
    const list = approvals.get(row.conversation_id) ?? [];
    list.push(approvalSummary(row));
    approvals.set(row.conversation_id, list);
  }
  for (const w of store.watchStore.list()) {
    if (!watching.has(w.status) && (w.resultAt ?? w.createdAt ?? "") < since)
      continue;
    const list = watches.get(w.chatId) ?? [];
    list.push(publicWatch(w));
    watches.set(w.chatId, list);
  }
  const lastLanding = db.prepare(
    "SELECT id,created_at,payload FROM events WHERE id=(SELECT MAX(event_id) FROM event_kinds WHERE conversation_id=? AND type='work' AND kind='land-result')",
  );
  const ahead = new Map(),
    landings = new Map();
  for (const c of chats)
    if (c.worktree) landings.set(c.id, lastLanding.get(c.id));
  const lastEventId = store.latestEventId();
  await limited(
    chats.filter((c) => c.worktree),
    4,
    async (c) =>
      ahead.set(
        c.id,
        await worktreeAhead(
          c.worktree,
          now,
          [c.updated_at, c.status, landings.get(c.id)?.id].join("/"),
        ),
      ),
  );
  const lastRequest = db.prepare(
    "SELECT content FROM messages WHERE conversation_id=? AND role='user' ORDER BY created_at DESC, rowid DESC LIMIT 1",
  );
  const out = {};
  for (const c of chats) {
    const run = runs.get(c.id),
      unlanded = ahead.get(c.id) ?? null,
      inScope =
        older ||
        run ||
        approvals.has(c.id) ||
        watches.has(c.id) ||
        unlanded > 0 ||
        c.owner_pause ||
        c.usage_stopped_at ||
        c.status === "needs-approval" ||
        (c.updated_at ?? "") >= since;
    if (!inScope) continue;
    let landedAt = null;
    if (c.worktree) {
      const landing = landings.get(c.id);
      if (
        landing &&
        landing.created_at >= since &&
        JSON.parse(landing.payload).result?.landed
      )
        landedAt = landing.created_at;
    }
    out[c.id] = {
      run: run
        ? {
            id: run.id,
            status: run.status,
            startedAt: run.created_at,
            step: currentStep(db, run.id),
          }
        : null,
      request: firstLine(
        run ? store.runRequest(run.id) : lastRequest.get(c.id)?.content,
      ),
      approvals: approvals.get(c.id) ?? [],
      watches: watches.get(c.id) ?? [],
      worktree: c.worktree
        ? { branch: c.worktree.branch, ahead: unlanded, landedAt }
        : null,
    };
  }
  return { lastEventId, chats: out };
}
