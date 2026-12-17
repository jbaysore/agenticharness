// Finds moments in chat history where an agent probably went wrong, for the
// failure report. Host only: no model calls. Every moment gets a deterministic
// signature, so thousands of them reach the one model pass as a few hundred
// counted signatures with a few examples each.
import { commandEvidence } from "./reliability.mjs";
import { harnessPrompt } from "./modes.mjs";
import { DETECTORS } from "./failure-detectors.mjs";

export { DETECTORS };
const tokensOf = (chars) => Math.ceil(chars / 4);
export const MAX_EXAMPLES = 3,
  MAX_SIGNATURES = 2000,
  // The owner's cap on material for one model pass, in tokens.
  REPORT_BUDGET = 90_000;
const EXCERPT = 400;

// Usage limits and billing stops are not agent mistakes. They are counted on
// their own and never sent to the model.
const ENVIRONMENT =
  /usage limit|usage boundary|usage-limit|quota|billing|credits|rate limit/i;
// Exit code 1 from a search means "no match", not a failure.
const SEARCHES = new Set(["rg", "grep", "findstr", "select-string"]);
// Short messages right after a reply that read like the user correcting or
// redirecting the agent. A heuristic: the report labels them as possible.
// "Don't" counts unless it is the owner being unsure ("I don't know").
const CORRECTION =
  /^(no\b|nope\b|wrong\b|stop\b|wait\b)|\b(?:don'?t|do not)\b(?!\s+(?:really\s+|actually\s+)?(?:know|understand|think|mind|care|love|see a reason)\b)|\b(why did you|why are you|that'?s not|that is not|not what i|you didn'?t|you forgot|you missed|undo|revert|instead)\b/i;

const clip = (text, n = EXCERPT) => {
  const flat = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > n ? flat.slice(0, n - 1) + "…" : flat;
};
// Line breaks kept visible, so a multi-line script does not read as
// statements run together.
const lines = (text) =>
  String(text ?? "")
    .replace(/\r/g, "")
    .replace(/\n+/g, " ⏎ ");
const OUTPUT_TAIL = 200;
// Terminal colours and titles, and PowerShell's CLIXML line breaks, are noise.
const plain = (text) =>
  String(text ?? "")
    .replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/_x000D__x000A_/g, "\n");

// What a finished command printed, as each provider records it.
export function commandOutput(payload) {
  const item = payload?.item;
  const text = (value) =>
    typeof value === "string"
      ? value
      : Array.isArray(value)
        ? value.map((part) => part?.text ?? "").join("\n")
        : "";
  if (payload?.kind === "tool-result")
    return (
      text(item) ||
      [item?.stdout, item?.stderr].map(text).filter(Boolean).join("\n") ||
      text(item?.content)
    ).replace(/^Error: Exit code -?\d+\s*/, "");
  if (item?.type === "commandExecution") return text(item.aggregatedOutput);
  if (item?.rawOutput)
    return text(item.rawOutput.stderr).trim()
      ? text(item.rawOutput.stderr)
      : text(item.rawOutput.stdout ?? item.rawOutput.output);
  return "";
}

// The command, its outcome and the end of its output, within one excerpt.
export function commandExcerpt(command, status, output = "") {
  const flat = lines(plain(output).trim()).replace(/\s+/g, " ").trim();
  const tail =
    flat.length > OUTPUT_TAIL ? "…" + flat.slice(-(OUTPUT_TAIL - 1)) : flat;
  const room = EXCERPT - status.length - (tail ? tail.length + 3 : 0);
  return (
    clip(lines(unwrapCommand(command)), room) +
    status +
    (tail ? " → " + tail : "")
  );
}

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// Lower case, with paths, hashes and numbers replaced, cut to a few words:
// two moments with the same cause should get the same key.
export function normalize(text, words = 8) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[a-z]:[\\/][^\s"'`]*/g, " path ")
    .replace(/(?:[\w.~-]*\/)+[\w.-]+/g, " path ")
    .replace(/\b[0-9a-f]{7,40}\b/g, " hash ")
    .replace(/\d+/g, " n ")
    .replace(/[^\w\s-]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, words)
    .join(" ");
}

// One POSIX shell word, such as Codex's quoting of a PowerShell script:
// 'a'"'"'b' is a'b. Null when the text is more than one word.
function shellWord(text) {
  let out = "",
    i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) return null;
      out += text.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\" && /["\\$`]/.test(text[i + 1] ?? "")) i++;
        out += text[i++];
      }
      if (i >= text.length) return null;
      i++;
    } else if (/\s/.test(c)) return null;
    else out += text[i++];
  }
  return out;
}

// The script without the PowerShell, bash or cmd wrapper some providers add.
export function unwrapCommand(command) {
  const text = String(command ?? "").trim();
  const wrapped = text.match(
    /^("[^"]*"|\S+)\s+(?:[-/]\w+\s+)*?(?:-Command|-c|-lc|\/c)\s+(.*)$/is,
  );
  if (
    !wrapped ||
    !/(?:powershell|pwsh|bash|sh|cmd)(?:\.exe)?"?$/i.test(wrapped[1])
  )
    return text;
  return shellWord(wrapped[2]) ?? wrapped[2].replace(/^["']|["']$/g, "");
}

// Top-level statements: split on ; && || and line breaks outside quotes and
// brackets, keeping a heredoc or here-string body with its statement.
export function shellStatements(script) {
  const out = [],
    tags = [];
  let current = "",
    quote = null,
    depth = 0,
    i = 0;
  const push = () => {
    if (current.trim()) out.push(current.trim());
    current = "";
  };
  while (i < script.length) {
    const c = script[i],
      rest = script.slice(i, i + 40);
    if (quote) {
      if (quote === '"' && c === "\\" && i + 1 < script.length) {
        current += c + script[i + 1];
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      current += c;
      i++;
      continue;
    }
    const here = /^@(['"])\r?\n/.exec(rest);
    if (here) {
      const end = script.indexOf("\n" + here[1] + "@", i + 2);
      const stop = end < 0 ? script.length : end + 3;
      current += script.slice(i, stop);
      i = stop;
      continue;
    }
    const doc = /^<<-?\s*(['"]?)([\w.-]+)\1/.exec(rest);
    if (doc) {
      tags.push(doc[2]);
      current += doc[0];
      i += doc[0].length;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    else if (c === "{" || c === "(") depth++;
    else if ((c === "}" || c === ")") && depth > 0) depth--;
    else if (c === "\n" && tags.length) {
      // The heredoc bodies run until each one's terminator line.
      let j = i;
      for (const tag of tags.splice(0)) {
        const end = new RegExp(
          `\\n[ \\t]*${tag.replace(/[.-]/g, "\\$&")}[ \\t]*(?=\\r?\\n|$)`,
        ).exec(script.slice(j));
        j = end ? j + end.index + end[0].length : script.length;
      }
      current += script.slice(i, j);
      i = j;
      continue;
    } else if (depth === 0) {
      const sep = /^(?:&&|\|\||;|\r?\n)/.exec(rest);
      if (sep) {
        push();
        i += sep[0].length;
        continue;
      }
    }
    current += c;
    i++;
  }
  push();
  return out;
}

// Setup and reporting steps around the command that decides a batch's exit:
// changing directory, setting variables, echoing, exiting with a saved code.
const SETUP =
  /^(?:cd|chdir|set-location|push-location|pop-location|export|set|echo|write-output|write-host|exit|return|if|remove-item\s+env:)\b|^\$|^[A-Za-z_]\w*=/i;

// Output filters at the end of a pipeline, which rarely decide its exit.
const FILTER =
  /^(?:select-object|select|where-object|out-null|out-file|out-string|out-host|format-\w+|tee-object|tee|sort-object|sort|measure-object|head|tail|wc|more|cat)\b/i;
// A PowerShell cmdlet fails with exit 1; a higher code came from a program.
const CMDLET =
  /^(?:get|set|select|out|write|remove|new|test|copy|move|join|split|convert(?:to|from)|import|export|invoke|start|stop|measure|where|foreach|sort|format|add|clear|resolve)-[a-z]+\b/i;

// The pipeline's last command that is not an output filter.
function pipelineStep(step) {
  const parts = [];
  let depth = 0,
    quote = null,
    from = 0;
  for (let i = 0; i < step.length; i++) {
    const c = step[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "{" || c === "(") depth++;
    else if (c === "}" || c === ")") depth--;
    else if (c === "|" && depth <= 0) {
      parts.push(step.slice(from, i).trim());
      from = i + 1;
    }
  }
  parts.push(step.slice(from).trim());
  return parts.findLast((p) => p && !FILTER.test(p)) ?? parts[0];
}

// The step whose exit code a batch reports: the last one that is not setup,
// or the one whose $LASTEXITCODE the script saved.
function decidingStep(script, exitCode) {
  const steps = [];
  let saved = null;
  for (const raw of shellStatements(script)) {
    let step = raw
      .replace(
        /^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|(?!\$\()\S*)\s+)+(?=\S)/,
        "",
      )
      .replace(/^&\s*/, "");
    if (/^\$[\w:]+\s*=\s*\$(?:LASTEXITCODE|\?)\s*$/i.test(step)) {
      saved ??= steps.at(-1) ?? null;
      continue;
    }
    if (/^\$env:/i.test(step)) continue;
    step = step.replace(/^\$\w+\s*=\s*/, "");
    if (SETUP.test(step)) continue;
    steps.push(pipelineStep(step));
  }
  if (saved) return saved;
  if (exitCode > 1) {
    const program = steps.findLast((s) => !CMDLET.test(s));
    if (program) return program;
  }
  return steps.at(-1) ?? pipelineStep(shellStatements(script)[0] ?? script);
}

// The program and subcommand a shell command runs, without the PowerShell or
// bash wrapper some providers add: "git rebase", "npm test", "node --test".
// For a batch, the step that decided its exit code.
export function commandHead(command, exitCode = null) {
  const text = decidingStep(unwrapCommand(command), exitCode);
  const [first = "", second = ""] = text.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const program = first
    .replace(/^["']|["']$/g, "")
    .split(/[\\/]/)
    .at(-1)
    .replace(/\.(exe|cmd|ps1|bat)$/i, "")
    .toLowerCase();
  const sub =
    /^[a-z][\w:-]*$/i.test(second) || /^--?[a-z]/i.test(second)
      ? " " + second.toLowerCase()
      : "";
  return (program + sub).trim() || "unknown";
}

function landReason(description) {
  const text = String(description ?? "");
  if (/conflict/i.test(text)) return "conflicts with main";
  if (/uncommitted/i.test(text)) return "uncommitted changes";
  if (/nothing to land/i.test(text)) return "nothing to land";
  if (/could not move/i.test(text))
    return "project folder could not move forward";
  if (/not on |is on .*, not/i.test(text)) return "wrong branch";
  if (/check/i.test(text)) return "check failed";
  return normalize(text, 6) || "unknown";
}

function collector(titles) {
  const signatures = new Map(),
    environment = new Map();
  const example = (e) => ({
    conversationId: e.conversationId ?? null,
    title: titles.get(e.conversationId) ?? null,
    runId: e.runId ?? null,
    eventId: e.eventId ?? null,
    at: e.at ?? null,
    excerpt: clip(e.excerpt),
  });
  return {
    signatures,
    environment,
    // A key that already names one chat (stops, corrections) keeps examples
    // from that chat; any other key prefers examples from different chats.
    add(detector, key, label, moment, { oneChat = false } = {}) {
      const id = detector + "|" + key;
      const entry = signatures.get(id) ?? {
        detector,
        key,
        label: clip(label, 160),
        count: 0,
        examples: [],
        chats: new Set(),
      };
      entry.count++;
      if (moment.conversationId) entry.chats.add(moment.conversationId);
      // Examples from different chats say more than three from one.
      if (
        entry.examples.length < MAX_EXAMPLES &&
        (oneChat ||
          !entry.examples.some(
            (e) =>
              e.conversationId && e.conversationId === moment.conversationId,
          ))
      )
        entry.examples.push(example(moment));
      signatures.set(id, entry);
    },
    env(key, label) {
      const entry = environment.get(key) ?? {
        key,
        label: clip(label, 160),
        count: 0,
      };
      entry.count++;
      environment.set(key, entry);
    },
  };
}

// Reads one window of history, (fromEvent, toEvent], from the event index.
// Messages, approvals and runs have no event id, so they are windowed by the
// times of those two events.
export function mineFailures(db, { fromEvent = 0, toEvent } = {}) {
  const last = db
    .prepare("SELECT COALESCE(MAX(id),0) AS id FROM events")
    .get().id;
  toEvent = Math.min(toEvent ?? last, last);
  const timeOf = (id) =>
    db
      .prepare(
        "SELECT created_at FROM events WHERE id<=? ORDER BY id DESC LIMIT 1",
      )
      .get(id)?.created_at ?? "";
  const fromTime = fromEvent > 0 ? timeOf(fromEvent) : "",
    toTime = timeOf(toEvent) || new Date().toISOString();
  const titles = new Map(
    db
      .prepare("SELECT id, title FROM conversations")
      .all()
      .map((c) => [c.id, c.title]),
  );
  const found = collector(titles);
  const work = (kinds, order = "k.event_id") =>
    db
      .prepare(
        `SELECT k.event_id AS id, k.conversation_id AS conversationId, k.run_id AS runId,
           k.kind, e.created_at AS createdAt, e.payload
         FROM event_kinds k JOIN events e ON e.id=k.event_id
         WHERE k.type='work' AND k.kind IN (${kinds.map(() => "?").join(",")})
           AND k.event_id>? AND k.event_id<=? ORDER BY ${order}`,
      )
      .iterate(...kinds, fromEvent, toEvent);
  const promptOf = db.prepare(
    "SELECT content FROM messages WHERE run_id=? AND role='user' ORDER BY created_at LIMIT 1",
  );
  const prompt = (runId) => (runId ? (promptOf.get(runId)?.content ?? "") : "");

  // Count each call once. A completed second opinion is context, not a failure.
  for (const row of work(["consult"])) {
    const p = parse(row.payload);
    if (!p?.item || p.status === "running") continue;
    if (p.status === "failed" && ENVIRONMENT.test(p.item.description)) {
      found.env("consult-usage", p.item.description);
      continue;
    }
    const label = p.status === "refused" ? p.item.description : p.reason;
    found.add(
      "consult",
      p.status + ":" + normalize(label, 8),
      "Consult " + p.status + " (" + label + ")",
      {
        ...row,
        eventId: row.id,
        at: row.createdAt,
        excerpt: [p.item.title, p.item.description, p.item.text]
          .filter(Boolean)
          .join(" "),
      },
    );
  }

  // Denials: the auto-reviewer, Goal mode and the owner declining an action.
  for (const row of work(["permission-review", "goal-declined"])) {
    const p = parse(row.payload);
    if (!p) continue;
    const moment = { ...row, eventId: row.id, at: row.createdAt };
    if (row.kind === "permission-review" && p.decision === "deny")
      found.add(
        "denials",
        "auto-review:" + normalize(p.item?.description, 6),
        "Auto-review declined: " + (p.item?.description ?? ""),
        { ...moment, excerpt: p.item?.description },
      );
    else if (row.kind === "goal-declined")
      found.add(
        "denials",
        "goal-declined:" + normalize(p.item?.description, 5),
        "Goal mode declined an action that needs you",
        {
          ...moment,
          excerpt: `${p.item?.title ?? ""}. ${p.item?.description ?? ""}`,
        },
      );
  }
  const declined = db
    .prepare(
      `SELECT conversation_id AS conversationId, run_id AS runId, request, response, created_at AS at
       FROM approvals WHERE created_at>? AND created_at<=? AND json_extract(response,'$.allow')=0`,
    )
    .all(fromTime, toTime);
  for (const row of declined) {
    const request = parse(row.request) ?? {},
      response = parse(row.response) ?? {},
      reviewer = /^Independent review/.test(response.reason ?? "");
    found.add(
      "denials",
      "declined:" +
        (request.kind ?? "action") +
        (reviewer ? ":plan-reviewer" : ""),
      reviewer
        ? "The independent plan reviewer sent a plan back"
        : `You declined a ${request.kind ?? "request"}`,
      {
        ...row,
        excerpt: `${request.title ?? ""}${response.reason ? ": " + response.reason : ""}`,
      },
    );
  }

  // Failed and repeated commands, run by run, and land_changes that did not land.
  // Harness's own commands stream their output as separate events.
  const hostOutput = db.prepare(
    `SELECT payload FROM events WHERE conversation_id=? AND type='work' AND id>? AND id<?
       AND json_extract(payload,'$.kind')='command-output' AND json_extract(payload,'$.itemId')=?
     ORDER BY id DESC LIMIT 5`,
  );
  let runId = null,
    batch = [];
  const flush = () => {
    const failures = new Map(),
      payloads = new Map(),
      starts = new Map();
    for (const e of batch) {
      payloads.set(e.id, e.payload);
      if (e.payload.kind === "host-command" && !starts.has(e.payload.id))
        starts.set(e.payload.id, e.id);
    }
    for (const c of commandEvidence(batch)) {
      if (c.outcome !== "failed" && c.outcome !== "timeout") continue;
      const head = commandHead(c.command, c.exitCode);
      if (c.exitCode === 1 && SEARCHES.has(head.split(" ")[0])) continue;
      const conversationId = batch[0].conversationId;
      const output = c.id.startsWith("host:")
        ? hostOutput
            .all(
              conversationId,
              starts.get(c.id.slice(5)) ?? c.eventId,
              c.eventId,
              c.id.slice(5),
            )
            .reverse()
            .map((r) => parse(r.payload)?.delta ?? "")
            .join("")
        : commandOutput(payloads.get(c.eventId));
      const moment = {
        conversationId,
        runId: c.runId,
        eventId: c.eventId,
        at: c.observedAt,
        excerpt: commandExcerpt(
          c.command,
          ` (${c.outcome}${Number.isInteger(c.exitCode) ? ", exit " + c.exitCode : ""})`,
          output,
        ),
      };
      found.add(
        "tools-checks",
        `command:${head}:${c.outcome}`,
        `Command ${c.outcome}: ${head}`,
        moment,
      );
      const same = normalize(c.command, 24);
      const seen = failures.get(same);
      if (seen === 1)
        found.add(
          "tools-checks",
          "repeated:" + head,
          `The same failing command was run again in one turn: ${head}`,
          moment,
        );
      failures.set(same, (seen ?? 0) + 1);
    }
    batch = [];
  };
  for (const row of work(
    [
      "tool",
      "tool-result",
      "host-command",
      "tool_call",
      "tool_call_update",
      "land-result",
    ],
    "k.run_id, k.event_id",
  )) {
    if (row.runId !== runId) {
      if (batch.length) flush();
      runId = row.runId;
    }
    const payload = parse(row.payload);
    if (!payload) continue;
    if (row.kind === "land-result" && payload.result?.landed === false) {
      const reason = landReason(payload.item?.description);
      found.add(
        "tools-checks",
        "land:" + reason,
        "land_changes did not land: " + reason,
        {
          ...row,
          eventId: row.id,
          at: row.createdAt,
          excerpt: payload.item?.description,
        },
      );
    }
    batch.push({
      id: row.id,
      runId: row.runId,
      conversationId: row.conversationId,
      createdAt: row.createdAt,
      payload,
    });
  }
  if (batch.length) flush();

  // Stops, and messages that read like the owner correcting the agent.
  for (const row of work(["cancellation"])) {
    const p = parse(row.payload);
    if (p?.state !== "requested") continue;
    found.add(
      "corrections-stops",
      "stop:" + row.conversationId,
      `You stopped a turn in "${titles.get(row.conversationId) ?? "a chat"}"`,
      {
        ...row,
        eventId: row.id,
        at: row.createdAt,
        excerpt: "Task: " + prompt(row.runId),
      },
      { oneChat: true },
    );
  }
  const replies = db
    .prepare(
      `SELECT * FROM (
         SELECT conversation_id AS conversationId, run_id AS runId, role, content, created_at AS at,
           LAG(role) OVER w AS previousRole, LAG(content) OVER w AS previous
         FROM messages WINDOW w AS (PARTITION BY conversation_id ORDER BY created_at, rowid))
       WHERE role='user' AND previousRole='assistant' AND at>? AND at<=?`,
    )
    .iterate(fromTime, toTime);
  for (const row of replies) {
    if (
      row.content.length > 1500 ||
      harnessPrompt(row.content) ||
      !CORRECTION.test(row.content.slice(0, 400))
    )
      continue;
    found.add(
      "corrections-stops",
      "correction:" + row.conversationId,
      `Possible correction in "${titles.get(row.conversationId) ?? "a chat"}"`,
      {
        ...row,
        excerpt: `You: ${clip(row.content, 260)} | After the agent said: ${clip(String(row.previous ?? "").slice(-300), 130)}`,
      },
      { oneChat: true },
    );
  }

  // Runs that failed or were interrupted, provider errors and Goal trouble.
  const runs = db
    .prepare(
      `SELECT id AS runId, conversation_id AS conversationId, status, error,
         COALESCE(ended_at, created_at) AS at FROM runs
       WHERE status IN ('failed','interrupted') AND COALESCE(ended_at, created_at)>? AND COALESCE(ended_at, created_at)<=?`,
    )
    .all(fromTime, toTime);
  for (const run of runs) {
    if (run.error && ENVIRONMENT.test(run.error)) {
      found.env("run:" + normalize(run.error, 6), run.error);
      continue;
    }
    const interrupted = run.status === "interrupted";
    found.add(
      "interruptions-goals",
      interrupted ? "run-interrupted" : "run-failed:" + normalize(run.error, 6),
      interrupted
        ? "A turn was interrupted"
        : "A turn failed: " + (run.error ?? "no error recorded"),
      {
        ...run,
        excerpt: `${run.error ? run.error + " | " : ""}Task: ${prompt(run.runId)}`,
      },
    );
  }
  const paused = new Map();
  for (const row of work([
    "error",
    "billing-stop",
    "goal-recovery",
    "goal-recovered",
    "goal",
  ])) {
    const p = parse(row.payload);
    if (!p) continue;
    const moment = { ...row, eventId: row.id, at: row.createdAt };
    if (row.kind === "billing-stop")
      found.env("billing-stop", p.reason ?? "Billing stop");
    else if (row.kind === "error") {
      const message = p.error?.message ?? String(p.error ?? "");
      if (
        ENVIRONMENT.test(message) ||
        /usageLimit/i.test(JSON.stringify(p.error?.codexErrorInfo ?? ""))
      )
        found.env("provider:" + normalize(message, 5), message);
      else
        found.add(
          "interruptions-goals",
          "provider-error:" + normalize(message, 5),
          "Provider error: " + message,
          {
            ...moment,
            excerpt: message,
          },
        );
    } else if (row.kind === "goal") {
      // Goal status is re-sent often; only a change into "paused" counts.
      const state = /^Goal (\w+)/.exec(p.item?.title ?? "")?.[1] ?? "";
      const chat = paused.get(row.conversationId) ?? {
        state: "",
        count: 0,
        moment: null,
      };
      if (state === "paused" && chat.state !== "paused") {
        chat.count++;
        chat.moment = { ...moment, excerpt: p.item?.title };
      }
      chat.state = state;
      paused.set(row.conversationId, chat);
    } else
      found.add(
        "interruptions-goals",
        row.kind,
        row.kind === "goal-recovery"
          ? "Harness repaired a Goal"
          : "Harness recovered a Goal",
        {
          ...moment,
          excerpt: `${p.item?.title ?? ""}. ${p.item?.description ?? ""}`,
        },
      );
  }
  for (const [, chat] of paused)
    if (chat.count > 1)
      found.add(
        "interruptions-goals",
        "goal-paused-repeatedly",
        "A Goal paused more than once",
        {
          ...chat.moment,
          excerpt: `Paused ${chat.count} times. ${chat.moment.excerpt ?? ""}`,
        },
      );

  const all = [...found.signatures.values()].sort((a, b) => b.count - a.count);
  const totals = Object.fromEntries(Object.keys(DETECTORS).map((d) => [d, 0]));
  for (const s of all) totals[s.detector] += s.count;
  const uncovered = db
    .prepare(
      `SELECT COUNT(*) AS n FROM event_kinds_coverage k JOIN conversations c ON c.id=k.conversation_id
       WHERE k.below_id>?`,
    )
    .get(fromEvent).n;
  return {
    window: { fromEvent, toEvent, fromTime: fromTime || null, toTime },
    totals,
    environment: [...found.environment.values()].sort(
      (a, b) => b.count - a.count,
    ),
    signatureCount: all.length,
    signatures: all.slice(0, MAX_SIGNATURES).map(({ chats, ...s }, i) => ({
      ...s,
      id: "S" + (i + 1),
      chats: chats.size,
    })),
    uncovered,
  };
}

export const REPORT_PROMPT = `You are doing error analysis on the history of a coding-agent workspace. Below are failure signatures the host found, each with an id, a category, how often it happened and up to three example excerpts. In a command excerpt, ⏎ marks a line break and the text after → is the end of the command's output; a batch of commands is labelled by the step that decided its exit code. Group the signatures into a failure taxonomy: each group is a set of signatures that share one underlying cause. A completed second opinion is context only. Omit it unless the excerpt shows misuse. Base causes on what the excerpts show and do not invent any. Leave out a signature that fits no group. For each group give a short name, one or two sentences on the cause, and one concrete proposed fix to the workspace, its agent instructions or the owner's workflow. Reply with JSON only, with no prose and no code fence, in this shape: {"groups":[{"name":"","description":"","signatures":["S1"],"fix":""}]}`;

// The signatures that fit the budget, most frequent first, as model material.
export function reportMaterial(signatures, budget = REPORT_BUDGET) {
  let tokens = tokensOf(REPORT_PROMPT.length);
  const blocks = [];
  for (const s of signatures) {
    const block =
      `[${s.id}] ${DETECTORS[s.detector]} · ${s.count}x in ${s.chats} chat${s.chats === 1 ? "" : "s"} · ${s.label}\n` +
      s.examples.map((e) => "  - " + e.excerpt).join("\n");
    const cost = tokensOf(block.length + 2);
    if (tokens + cost > budget) break;
    tokens += cost;
    blocks.push({ id: s.id, block });
  }
  return {
    task: REPORT_PROMPT + "\n\n" + blocks.map((b) => b.block).join("\n\n"),
    tokens,
    included: blocks.map((b) => b.id),
    left: signatures.length - blocks.length,
  };
}

const text = (value, n) => clip(typeof value === "string" ? value : "", n);

// The model's grouping, checked against what the host sent: unknown ids are
// dropped, each signature belongs to one group, and counts and examples come
// from the host, never from the model's text.
export function taxonomy(answer, signatures, included) {
  const start = answer.indexOf("{"),
    end = answer.lastIndexOf("}");
  if (start < 0 || end < start)
    throw new Error("The worker did not return JSON.");
  const parsed = JSON.parse(answer.slice(start, end + 1));
  const sent = new Set(included),
    byId = new Map(
      signatures.filter((s) => sent.has(s.id)).map((s) => [s.id, s]),
    ),
    used = new Set();
  const groups = (Array.isArray(parsed?.groups) ? parsed.groups : [])
    .map((g) => {
      const ids = [
        ...new Set(
          (Array.isArray(g?.signatures) ? g.signatures : []).map(String),
        ),
      ].filter((id) => byId.has(id) && !used.has(id));
      ids.forEach((id) => used.add(id));
      const members = ids.map((id) => byId.get(id));
      return {
        name: text(g?.name, 120),
        description: text(g?.description, 600),
        fix: text(g?.fix, 600),
        signatures: ids,
        count: members.reduce((sum, s) => sum + s.count, 0),
        examples: members.flatMap((s) => s.examples).slice(0, 5),
      };
    })
    .filter((g) => g.name && g.signatures.length)
    .sort((a, b) => b.count - a.count);
  return {
    groups,
    unclassified: [...byId.keys()].filter((id) => !used.has(id)),
  };
}
