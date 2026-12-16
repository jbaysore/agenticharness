import React, { useState, useEffect } from "react";
import { api } from "./api.mjs";
import { Modal } from "./components.jsx";
import "./automations.css";

const url = "/api/automations";
const when = (t) =>
  t
    ? new Date(t).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
const conditions = {
  always: "Every time",
  activity: "New user messages",
  commits: "New commits",
  file: "File appeared or changed",
  memory: "New Memory Web issues",
  failures: "New automation failures",
  watch: "Completed GitHub CI or PR watch",
};
const templates = [
  {
    name: "Daily review",
    frequency: "daily",
    condition: "activity",
    prompt:
      "Review recent activity since the last run using history search. Flag important overlooked work, with evidence and links.",
  },
  {
    name: "Documentation gardening",
    frequency: "weekly",
    condition: "commits",
    prompt: "/garden-docs",
  },
  {
    name: "Code gardening",
    frequency: "weekly",
    condition: "commits",
    prompt: "/garden-code",
    time: "10:00",
  },
  {
    name: "Memory gardening",
    frequency: "heartbeat",
    condition: "memory",
    interval: 10080,
    prompt: "/garden-memory",
  },
  { name: "Failure report", kind: "report" },
  { name: "Reminder", kind: "notify" },
];
function initial(state, draft = {}) {
  const provider = state.providers.find(
    (p) => ["codex", "claude"].includes(p.id) && p.connected && p.models.length,
  );
  return {
    name: "",
    kind: "agent",
    prompt: "",
    projectId: "",
    condition: "always",
    frequency: "daily",
    time: "09:00",
    interval: 1440,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    weekday: 0,
    monthday: 1,
    provider: provider?.id || "codex",
    model: provider?.models.find((m) => !m.disabled)?.id || "",
    access: "investigate",
    timeout: 30,
    catchUp: true,
    notify: true,
    ...draft,
  };
}
// Assistant text can prefill a form, never approve a job or change a saved one.
export function AutomationDraft({ reply, chat }) {
  const match = reply.match(/\x60{3}automation\s*([\s\S]*?)\x60{3}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]),
      draft = { projectId: chat.directoryless ? "" : chat.project_id };
    for (const k of [
      "name",
      "prompt",
      "kind",
      "condition",
      "frequency",
      "interval",
      "time",
      "weekday",
      "monthday",
      "path",
    ])
      if (["string", "number"].includes(typeof parsed[k])) draft[k] = parsed[k];
    return (
      <button
        className="secondary"
        onClick={() =>
          window.dispatchEvent(
            new CustomEvent("automation-draft", { detail: draft }),
          )
        }
      >
        Review automation
      </button>
    );
  } catch {
    return null;
  }
}
function Fields({ value, change, fields }) {
  return (
    <div className="automation-fields">
      {fields.filter(Boolean).map(([key, label, type = "text"]) => {
        const v = value[key] ?? "",
          check = type === "checkbox";
        const props = {
          value: v,
          onChange: (e) =>
            change({
              [key]: check
                ? e.target.checked
                : type === "number" || ["weekday", "monthday"].includes(key)
                  ? Number(e.target.value)
                  : e.target.value,
            }),
        };
        return (
          <label
            key={key}
            className={type === "textarea" ? "full" : check ? "check" : ""}
          >
            {check && (
              <input type="checkbox" checked={!!v} onChange={props.onChange} />
            )}
            {label}
            {!check &&
              (typeof type === "object" ? (
                <select {...props}>
                  {Object.entries(type).map(([k, t]) => (
                    <option key={k} value={k}>
                      {t}
                    </option>
                  ))}
                </select>
              ) : type === "textarea" ? (
                <textarea rows="4" {...props} />
              ) : (
                <input type={type} {...props} />
              ))}
          </label>
        );
      })}
    </div>
  );
}
function Editor({ v, set, state, worker }) {
  const update = (patch) => {
    if (patch.access && patch.access !== "apply") {
      patch.goal = false;
      patch.followUp = false;
      patch.delegate = false;
    }
    if (patch.provider) {
      patch.model =
        state.providers
          .find((p) => p.id === patch.provider)
          ?.models.find((m) => !m.disabled)?.id || "";
      patch.effort = "";
    }
    if (patch.model) patch.effort = "";
    if (patch.frequency === "heartbeat" && v.condition === "always")
      patch.condition = "activity";
    set({ ...v, ...patch });
  };
  const models =
    state.providers
      .find((p) => p.id === v.provider)
      ?.models.filter((m) => !m.disabled) ?? [];
  const efforts = models.find((m) => m.id === v.model)?.efforts ?? [];
  const options = (values) => Object.fromEntries(values.map((v) => [v, v]));
  const fields = (items) => <Fields value={v} change={update} fields={items} />;
  const heartbeat = v.frequency === "heartbeat",
    agent = v.kind === "agent";
  const weekly =
    { daily: 7, weekly: 1, monthly: 1 }[v.frequency] ??
    Math.ceil(10080 / Math.max(1, v.interval));
  return (
    <>
      {fields([
        ["name", "Name"],
        [
          "kind",
          "Action",
          {
            agent: "Run agent",
            notify: "Ping only",
            report: "Generate failure report",
          },
        ],
      ])}
      {v.kind === "report" ? (
        <p>
          Every 30 days from the most recent finished report. If due, prepare
          immediately. Group once using the first available configured
          subscription worker (up to about 90,000 input tokens). Current worker
          — {worker.name || worker.reason}
        </p>
      ) : (
        <>
          {fields([
            [
              "projectId",
              "Scope",
              {
                "": "Global",
                ...Object.fromEntries(
                  state.projects
                    .filter((p) => !p.scratch)
                    .map((p) => [p.id, p.name]),
                ),
              },
            ],
            ["condition", "Run when", conditions],
            ["commits", "file"].includes(v.condition) && [
              "path",
              v.condition === "file"
                ? "Project-relative file"
                : "File or directory (optional)",
            ],
            [
              "prompt",
              agent ? "Instructions or /skill" : "Reminder",
              "textarea",
            ],
            [
              "frequency",
              "Schedule",
              {
                heartbeat: "Heartbeat",
                interval: "Fixed interval",
                daily: "Daily",
                weekly: "Weekly",
                monthly: "Monthly",
              },
            ],
            ["interval", "heartbeat"].includes(v.frequency)
              ? [
                  "interval",
                  heartbeat
                    ? "Minimum minutes between runs"
                    : "Every (minutes)",
                  "number",
                ]
              : ["time", "Time", "time"],
            v.frequency === "weekly" && [
              "weekday",
              "Day",
              [
                "Sunday",
                "Monday",
                "Tuesday",
                "Wednesday",
                "Thursday",
                "Friday",
                "Saturday",
              ],
            ],
            v.frequency === "monthly" && ["monthday", "Day of month", "number"],
            !["interval", "heartbeat"].includes(v.frequency) && [
              "zone",
              "Time zone",
            ],
            !heartbeat && [
              "catchUp",
              "Catch up once after downtime",
              "checkbox",
            ],
          ])}
          {agent && (
            <>
              {fields([
                [
                  "access",
                  "Permission",
                  {
                    investigate: "Investigate · read only",
                    prepare: "Prepare · Codex worktree",
                    apply: "Apply · allow delivery",
                  },
                ],
                [
                  "provider",
                  "Subscription",
                  { codex: "Codex", claude: "Claude" },
                ],
                [
                  "model",
                  "Model",
                  { "": "Select a model", ...options(models.map((m) => m.id)) },
                ],
                [
                  "effort",
                  "Effort",
                  { "": "Provider default", ...options(efforts) },
                ],
                ["timeout", "Time limit (minutes)", "number"],
                ["notify", "Ping on results", "checkbox"],
                ["goal", "Goal mode (Apply only)", "checkbox"],
                v.access === "apply" &&
                  v.projectId && [
                    "followUp",
                    "Allow one timer or CI follow-up",
                    "checkbox",
                  ],
                v.access === "apply" &&
                  v.projectId &&
                  !v.prompt.includes("/garden-") && [
                    "delegate",
                    "Allow configured worker delegation",
                    "checkbox",
                  ],
              ])}
              <p className="muted small">
                Up to {weekly.toLocaleString()} scheduled{" "}
                {weekly === 1 ? "run" : "runs"} in seven days before global
                limits. Each run starts a fresh chat.{" "}
                {v.access === "apply"
                  ? "Apply can edit, commit and publish verified changes under project rules. Memory gardening writes and syncs notes."
                  : v.access === "prepare"
                    ? "Local edits only. Review before delivery."
                    : "Ask mode can report findings only."}{" "}
                {v.goal ? "A Goal may make many requests before timeout." : ""}{" "}
                {v.followUp &&
                  "A follow-up uses another start and may reload a cold session. "}
                {v.delegate && "Worker calls use additional included usage. "}
                Problems always ping.
              </p>
            </>
          )}
        </>
      )}
    </>
  );
}
export function Automations({ state, draft, close, openChat, reports }) {
  const [data, set] = useState(),
    [edit, editJob] = useState(draft ? initial(state, draft) : null),
    [limits, configure] = useState(),
    [error, fail] = useState(""),
    [busy, lock] = useState(false);
  useEffect(() => {
    let gone = false;
    const poll = () =>
      api(url)
        .then((x) => {
          if (!gone) set(x);
        })
        .catch((e) => {
          if (!gone) fail(e.message);
        });
    poll();
    const timer = setInterval(poll, 5000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, []);
  async function act(action, id, input) {
    lock(true);
    fail("");
    try {
      set(await api(url, { action, id, input }));
      editJob(null);
      configure(null);
    } catch (e) {
      fail(e.message);
    } finally {
      lock(false);
    }
  }
  const button = (title, fn, style = "secondary") => (
    <button type="button" className={style} disabled={busy} onClick={fn}>
      {title}
    </button>
  );
  const jobRow = (j) => (
    <section className="automation-row" key={j.id}>
      <strong>
        {j.unread ? "● " : ""}
        {j.name}
      </strong>
      <div>
        {state.projects.find((p) => p.id === j.projectId)?.name || "Global"} ·{" "}
        {j.kind === "report"
          ? "Every 30 days"
          : j.frequency + " · " + conditions[j.condition]}{" "}
        · {j.access || j.kind}
      </div>
      <div className="muted small">
        {j.running?.parked
          ? !j.enabled
            ? "Follow-up paused"
            : j.wait || "Waiting for a timer or CI result"
          : j.running
            ? "Running since " + when(j.running.started)
            : !j.enabled
              ? "Paused"
              : j.wait ||
                (j.force ? "Queued" : "Next " + when(j.retry || j.next))}
        {j.last ? " · Last success " + when(j.last) : ""}
      </div>
      <div className="skill-actions">
        {j.running?.chatId &&
          button("Open chat", () => openChat(j.running.chatId))}
        {j.running ? (
          button("Stop", () => act("stop", j.id))
        ) : (
          <>
            {j.enabled && button("Run now", () => act("run", j.id))}
            {button("Edit", () => editJob(initial(state, j)))}
            {j.enabled && button("Skip next", () => act("skip", j.id))}
            {button("Delete", () => {
              if (window.confirm("Delete " + j.name + "?")) act("delete", j.id);
            })}
          </>
        )}
        {button(j.enabled ? "Pause" : "Resume", () =>
          act(j.enabled ? "pause" : "resume", j.id),
        )}
      </div>
    </section>
  );
  return (
    <Modal
      title={
        edit
          ? "Review automation"
          : limits
            ? "Automation limits"
            : "Automations"
      }
      wide
      onClose={close}
    >
      <div className="automations">
        {!data ? (
          "Loading…"
        ) : edit || limits ? (
          <>
            {edit ? (
              <Editor
                v={edit}
                set={editJob}
                state={state}
                worker={data.worker}
              />
            ) : (
              <>
                <Fields
                  value={limits}
                  change={(patch) => configure({ ...limits, ...patch })}
                  fields={[
                    ["enabled", "Allow automatic AI starts", "checkbox"],
                    ["heartbeat", "Heartbeat (minutes)", "number"],
                    ["daily", "Starts per rolling day", "number"],
                    ["weekly", "Starts per rolling week", "number"],
                    ["reserve", "Reserve at least (%)", "number"],
                    ["from", "Start hour (host, 0–23)", "number"],
                    ["to", "End hour (host, 1–24)", "number"],
                  ]}
                />
                <p className="muted small">
                  Pings and host checks continue while AI starts are paused. The
                  limits count assignments, not model requests. A positive
                  reserve requires a reported usage meter.
                </p>
              </>
            )}
            <div className="skill-actions">
              {button(
                edit
                  ? edit.id
                    ? "Save changes"
                    : "Approve and enable"
                  : "Save limits",
                () => act(edit ? "save" : "limits", edit?.id, edit || limits),
                "primary",
              )}
              {button("Cancel", () => {
                configure(null);
                editJob(null);
                fail("");
              })}
            </div>
          </>
        ) : (
          <>
            <div className="skill-actions">
              {button(
                "New automation",
                () => editJob(initial(state)),
                "primary",
              )}
              {button("Limits", () => configure(data.limits))}
              {button(data.limits.enabled ? "Pause AI" : "Resume AI", () =>
                act("limits", null, {
                  ...data.limits,
                  enabled: !data.limits.enabled,
                }),
              )}
              {data.jobs.some((j) => j.unread) &&
                button("Mark read", () => act("read"))}
            </div>
            <p>
              Heartbeat every {data.limits.heartbeat} min · Last check{" "}
              {when(data.checked)}
              <br />
              AI starts · {data.counts.daily}/{data.limits.daily} today (24h) ·{" "}
              {data.counts.weekly}/{data.limits.weekly} this week (7d)
            </p>
            <h3>Start from a template</h3>
            <div className="skill-actions">
              {templates.map((t) => (
                <React.Fragment key={t.name}>
                  {button(t.name, () => editJob(initial(state, t)))}
                </React.Fragment>
              ))}
            </div>
            {[true, false].map((h) => (
              <React.Fragment key={String(h)}>
                <h3>{h ? "Standing instructions" : "Schedules"}</h3>
                {data.jobs
                  .filter((j) => (j.frequency === "heartbeat") === h)
                  .map(jobRow)}
                {!data.jobs.some(
                  (j) => (j.frequency === "heartbeat") === h,
                ) && <p className="muted small">None configured</p>}
              </React.Fragment>
            ))}
            <h3>Recent runs</h3>
            {data.history.map((r, i) => (
              <section className="automation-row" key={r.id || i}>
                <strong>
                  {r.name} · {r.status}
                </strong>
                <div className="muted small">
                  {when(r.at)}{" "}
                  {r.tokens
                    ? " · " + r.tokens.toLocaleString() + " reported tokens"
                    : ""}
                </div>
                <div>{r.detail}</div>
                {r.chatId && button("Open chat", () => openChat(r.chatId))}
                {r.reportId && button("View report", () => reports(r.reportId))}
              </section>
            ))}
          </>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
