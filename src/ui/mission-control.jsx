import "./mission.css";
import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "./api.mjs";
import { Icon } from "./components.jsx";
import { GoalProgress } from "./goal-progress.jsx";
import {
  chatMarker,
  chatMarkerLabel,
  providerStatusLabel,
  usageWindows,
  resetCountdown,
  usageReadingStale,
} from "./status.mjs";
import { labels, missionList, nowLine, watchChip } from "./mission.mjs";

const storageKey = "harness.mission.v1";
function preferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    return {
      project: typeof saved.project === "string" ? saved.project : "",
      filters: saved.filters.filter((k) => Object.hasOwn(labels, k)),
      older: saved.older === true,
    };
  } catch {
    return { project: "", filters: [], older: false };
  }
}

function useMission(older) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [attempt, retry] = useState(0);
  useEffect(() => {
    let stopped = false,
      loading = false,
      queued = false,
      timer;
    async function load() {
      timer = null;
      if (loading) {
        queued = true;
        return;
      }
      loading = true;
      try {
        const result = await api("/api/mission" + (older ? "?older=1" : ""));
        if (!stopped) {
          setData(result.chats);
          setError("");
        }
      } catch (e) {
        if (!stopped) setError(e.message);
      } finally {
        loading = false;
        if (queued && !stopped) {
          queued = false;
          schedule();
        }
      }
    }
    // Coalesce bursts without starving the display during long turns.
    function schedule() {
      timer ??= setTimeout(load, 400);
    }
    function activity({ detail: e }) {
      if (
        e.type === "work" &&
        ["command-output", "token-usage"].includes(e.payload?.kind)
      )
        return;
      if (
        [
          "resync",
          "run",
          "watch",
          "approval",
          "approval-resolved",
          "work",
        ].includes(e.type) ||
        (e.type === "chat" && !e.payload?.read)
      )
        schedule();
    }
    load();
    window.addEventListener("harness-activity", activity);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("harness-activity", activity);
    };
  }, [older, attempt]);
  return { data, error, reload: () => retry((n) => n + 1) };
}

function Limits({ providers, now }) {
  return (
    <div className="mission-limits">
      {providers
        .filter((p) => ["codex", "claude"].includes(p.id))
        .map((p) => {
          const windows = usageWindows(p),
            status = providerStatusLabel(p);
          return (
            <div key={p.id} className={p.id}>
              <strong>
                <i className="provider-dot" />
                {p.name}
              </strong>
              {usageReadingStale(p, now) ? (
                <span>Last known usage</span>
              ) : status !== "Connected" ? (
                <span>{status}</span>
              ) : !windows.length ? (
                <span>Usage unknown</span>
              ) : null}
              {windows.map((w, i) => {
                const used = 100 - w.remaining,
                  reset = resetCountdown(w.resetsAt, now);
                return (
                  <div key={i} className="mission-meter">
                    <span>{w.name.replace(/ limit$/, "")}</span>
                    <progress
                      aria-label={w.name + " used"}
                      value={used}
                      max={100}
                    />
                    <span>{used}% used</span>
                    {reset && <span>Resets in {reset}</span>}
                  </div>
                );
              })}
            </div>
          );
        })}
    </div>
  );
}

function age(date, now) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(date)) / 60000));
  return minutes < 1
    ? "<1m"
    : minutes < 60
      ? minutes + "m"
      : minutes < 1440
        ? Math.floor(minutes / 60) + "h"
        : Math.floor(minutes / 1440) + "d";
}

function Card({ row, now, onOpenChat }) {
  const { chat, extra, state } = row,
    marker = chatMarker(chat),
    tree = extra.worktree,
    line = nowLine(chat, extra);
  const status =
    chatMarkerLabel(marker, chat) ||
    (state === "failed"
      ? "Stopped before finishing"
      : (labels[state] ?? "Idle"));
  return (
    <li className={"mission-card " + chat.provider + " " + state}>
      <button
        className="mission-jump"
        onClick={(e) => onOpenChat(chat.id, e.ctrlKey || e.metaKey)}
        onAuxClick={(e) => {
          if (e.button === 1) onOpenChat(chat.id, true);
        }}
        title="Open chat · Ctrl-click to replace Mission control"
      >
        <span className="mission-title">
          <i className="provider-dot" title={chat.provider} />
          <strong>{chat.title}</strong>
          <time dateTime={chat.updated_at}>
            {extra.run
              ? age(extra.run.startedAt, now) + " elapsed"
              : age(chat.updated_at, now) + " ago"}
          </time>
        </span>
        <span className="mission-meta">
          <b>{status}</b>
          {chat.mode && chat.mode !== "default" && <span>{chat.mode}</span>}
        </span>
        {line && (
          <span className="mission-line" title={line}>
            {line}
          </span>
        )}
        {(extra.watches.length > 0 || tree) && (
          <span className="mission-chips">
            {extra.watches.map((w) => (
              <span key={w.id} title={w.reason ?? w.repository ?? w.path}>
                {watchChip(w)}
              </span>
            ))}
            {tree && (
              <span>
                {tree.branch}
                {tree.ahead > 0
                  ? " · " + tree.ahead + " unlanded"
                  : tree.landedAt && Date.parse(tree.landedAt) >= now - 86400000
                    ? " · landed"
                    : ""}
              </span>
            )}
          </span>
        )}
      </button>
      {chat.mode === "goal" && (
        <GoalProgress compact chat={{ ...chat, activeRun: extra.run }} />
      )}
    </li>
  );
}

export const MissionControl = forwardRef(function MissionControl(
  {
    state,
    needs,
    focused,
    headerDrag,
    dropTarget,
    onFocus,
    onClose,
    onOpenChat,
  },
  ref,
) {
  const root = useRef(null),
    [prefs, setPrefs] = useState(preferences),
    [now, setNow] = useState(Date.now);
  const { data, error, reload } = useMission(prefs.older);
  useImperativeHandle(
    ref,
    () => ({ focus: () => root.current.focus(), send: () => {} }),
    [],
  );
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs));
    } catch {}
  }, [prefs]);
  const { counts, choices, groups } = useMemo(
    () => missionList(state.conversations, data ?? {}, state.projects, { ...prefs, now }),
    [state.conversations, data, state.projects, prefs, now],
  );
  const { filters, project, older } = prefs;
  const change = (patch) => setPrefs({ ...prefs, ...patch });
  return (
    <section
      ref={root}
      tabIndex={-1}
      aria-label="Mission control"
      className={"chat-pane mission-pane" + (focused ? " focused" : "")}
      onPointerDown={onFocus}
      onFocus={onFocus}
    >
      <header
        className={"pane-header" + (dropTarget ? " drop-target" : "")}
        draggable={!!headerDrag}
        {...headerDrag}
      >
        <Icon name="radar" size={15} />
        <strong>Mission control</strong>
        {!!needs && (
          <span className="mission-badge">
            {needs} need{needs === 1 ? "s" : ""} you
          </span>
        )}
        <button
          className="icon-button"
          aria-label="Close Mission control"
          onClick={onClose}
        >
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="mission-scroll" tabIndex={0}>
        <div className="mission-counts">
          {Object.entries(labels).map(([key, label]) => (
            <button
              key={key}
              aria-pressed={filters.includes(key)}
              onClick={() =>
                change({
                  filters: filters.includes(key)
                    ? filters.filter((k) => k !== key)
                    : [...filters, key],
                })
              }
            >
              <strong
                className={
                  key === "needs-you" && counts[key] ? "mission-signal" : ""
                }
              >
                {counts[key]}
              </strong>
              {label}
            </button>
          ))}
        </div>
        <Limits providers={state.providers} now={now} />
        <div className="mission-options">
          <button
            aria-pressed={!project}
            onClick={() => change({ project: "" })}
          >
            All
          </button>
          {choices.map(([id, name]) => (
            <button
              key={id}
              aria-pressed={project === id}
              onClick={() => change({ project: project === id ? "" : id })}
            >
              {name}
            </button>
          ))}
          {(filters.length > 0 || project) && (
            <button onClick={() => change({ filters: [], project: "" })}>
              Clear filters
            </button>
          )}
          <label>
            <input
              type="checkbox"
              checked={older}
              onChange={() => change({ older: !older })}
            />
            Show older
          </label>
        </div>
        {error ? (
          <p role="alert">
            {error} <button onClick={reload}>Retry</button>
          </p>
        ) : !data ? (
          <p role="status">Loading activity…</p>
        ) : !groups.length ? (
          <p role="status">
            {filters.length || project
              ? "No chats match these filters."
              : "No activity in the last 24 hours."}
          </p>
        ) : null}
        {groups.map((group) => (
          <section key={group.id}>
            <h3>
              {group.name} <span>{group.chats.length}</span>
              {!!group.needs && (
                <small className="mission-signal">
                  {group.needs} need{group.needs === 1 ? "s" : ""} you
                </small>
              )}
            </h3>
            <ul>
              {group.chats.map((row) => (
                <Card
                  key={row.chat.id}
                  row={row}
                  now={now}
                  onOpenChat={onOpenChat}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
});
