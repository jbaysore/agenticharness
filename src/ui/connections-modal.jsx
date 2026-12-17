import React, { useEffect, useRef, useState } from "react";
import { api } from "./api.mjs";
import { serverClock } from "./clock.mjs";
import { Icon, Modal } from "./components.jsx";
import { ReviewerSettingsForm } from "./rules-modal.jsx";
import { ClaudeResets } from "./claude-resets.jsx";
import { ClaudeSignIn } from "./claude-sign-in.jsx";
import { OpenRouterSettings } from "./openrouter-settings.jsx";
import {
  cursorMonthlyReset,
  cursorResetLabel,
  usageGlance,
  usageVerificationLabel,
} from "./status.mjs";

const SETTINGS = [
  { id: "reviewers", name: "Reviewing agents" },
  { id: "sounds", name: "Sounds" },
  { id: "history", name: "Conversation history" },
  { id: "data", name: "Backup & remote access" },
];

// One section at a time: agents on top, host settings below. The first
// agent that can't work opens by default, so a problem is what you see first.
export function ConnectionsModal({
  state,
  setState,
  busy,
  action,
  report,
  refresh,
  refreshProviders,
  turnSound,
  soundEnabled,
  setSoundEnabled,
  section,
  onSection,
  onClose,
}) {
  const now = serverClock.now();
  const agents = state.providers.map((p) => {
    const g = usageGlance(p, now);
    return {
      id: p.id,
      name: p.name,
      provider: p,
      warn: !!p.blockReason,
      summary: !p.connected
        ? "Off"
        : g.remaining === null
          ? g.level === "out" ? "0%" : ""
          : g.remaining + "%",
      level: g.level,
    };
  });
  if (state.cursorEnabled === false && !agents.some((a) => a.id === "cursor"))
    agents.push({ id: "cursor", name: "Cursor", summary: "Off", level: "off" });
  const items = [...agents, ...SETTINGS];
  const selected = items.some((i) => i.id === section)
    ? section
    : (agents.find((a) => a.warn) ?? items[0]).id;
  const menu = useRef(null);
  // On a phone the menu is a sideways strip; keep the open section in it.
  useEffect(() => {
    menu.current
      ?.querySelector(`[data-section="${selected}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);
  const move = (event) => {
    const keys = { ArrowDown: 1, ArrowUp: -1, Home: "first", End: "last" };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const at = items.findIndex((i) => i.id === selected);
    const step = keys[event.key];
    const next =
      step === "first"
        ? 0
        : step === "last"
          ? items.length - 1
          : (at + step + items.length) % items.length;
    onSection(items[next].id);
    menu.current
      ?.querySelector(`[data-section="${items[next].id}"]`)
      ?.focus();
  };
  const tab = (item, children) => (
    <button
      key={item.id}
      type="button"
      role="tab"
      id={"connections-tab-" + item.id}
      data-section={item.id}
      aria-selected={item.id === selected}
      aria-controls="connections-pane"
      tabIndex={item.id === selected ? 0 : -1}
      className={"settings-tab" + (item.id === selected ? " active" : "")}
      onClick={() => onSection(item.id)}
    >
      {children}
    </button>
  );
  const agent = agents.find((a) => a.id === selected);
  return (
    <Modal
      title="Connections & usage"
      wide
      className="settings"
      onClose={onClose}
    >
      <div className="settings-layout">
        <nav
          className="settings-menu"
          role="tablist"
          aria-orientation="vertical"
          aria-label="Connections and settings"
          ref={menu}
          onKeyDown={move}
        >
          <span className="settings-group" aria-hidden="true">
            Agents
          </span>
          {agents.map((a) =>
            tab(
              a,
              <>
                <span className={"provider-dot " + a.id} />
                <span className="settings-tab-name">{a.name}</span>
                {a.warn && (
                  <span
                    className="status-dot warning"
                    aria-label="Needs attention"
                  />
                )}
                {a.summary && (
                  <span className={"settings-tab-meta " + a.level}>
                    {a.summary}
                  </span>
                )}
              </>,
            ),
          )}
          <span className="settings-group" aria-hidden="true">
            Settings
          </span>
          {SETTINGS.map((s) =>
            tab(s, <span className="settings-tab-name">{s.name}</span>),
          )}
        </nav>
        <div
          className="settings-pane"
          role="tabpanel"
          id="connections-pane"
          aria-labelledby={"connections-tab-" + selected}
          tabIndex={0}
          key={selected}
        >
          {agent?.provider ? (
            <ProviderPane
              p={agent.provider}
              now={now}
              busy={busy}
              action={action}
              report={report}
              setState={setState}
              refreshProviders={refreshProviders}
            />
          ) : agent ? (
            <CursorOff busy={busy} action={action} setState={setState} />
          ) : selected === "reviewers" ? (
            state.rules ? (
              <ReviewerSettingsForm
                rules={state.rules}
                providers={state.providers}
                onSaved={refresh}
              />
            ) : (
              <p className="muted">Agent rules are still loading.</p>
            )
          ) : selected === "sounds" ? (
            <SoundSettings
              turnSound={turnSound}
              soundEnabled={soundEnabled}
              setSoundEnabled={setSoundEnabled}
            />
          ) : selected === "history" ? (
            <HistorySettings
              state={state}
              setState={setState}
              report={report}
            />
          ) : (
            <DataSettings
              state={state}
              action={action}
              report={report}
              refresh={refresh}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}

function ProviderPane({ p, now, busy, action, report, setState, refreshProviders }) {
  const usageLabel = usageVerificationLabel(p, now);
  const windows = (p.usage?.windows ?? []).filter(
    (w) => typeof w.usedPercent === "number",
  );
  return (
    <>
      <section className={"connection " + p.id}>
        <header>
          <span className={"provider-dot " + p.id} />
          <h3>{p.name}</h3>
          <span className={"badge " + (p.connected ? "ok" : "off")}>
            {p.connected ? "Connected" : "Not connected"}
          </span>
          <button
            className="secondary settings-refresh"
            disabled={busy}
            onClick={refreshProviders}
            title="Check every agent's sign-in and usage again"
          >
            <Icon name="refresh" size={14} />
            {busy ? "Checking…" : "Refresh"}
          </button>
        </header>
        <p>
          {p.route} <span className="muted">· {p.plan}</span>
        </p>
        {p.blockReason && <p className="error-text">{p.blockReason}</p>}
        {p.signIn && (
          <ClaudeSignIn
            request={p.signIn}
            disabled={busy}
            report={report}
            onProviders={(providers) => setState((s) => ({ ...s, providers }))}
          />
        )}
        {usageLabel && (
          <p className="muted small" role="status" title={p.usage.lastConfirmedAt}>
            {usageLabel}
          </p>
        )}
        {p.id === "openrouter" && p.usage?.requestsRemaining != null ? (
          <p>
            {p.usage.requestsRemaining} of {p.usage.requestsLimit} free-model
            requests remaining today.
          </p>
        ) : windows.length ? (
          windows.map((w, i) => (
            <div className="usage-meter" key={i}>
              <div>
                <span>
                  {w.label ?? w.bucket}
                  {w.windowMinutes
                    ? " · " +
                      (w.windowMinutes >= 1440
                        ? Math.round(w.windowMinutes / 1440) + " days"
                        : Math.round(w.windowMinutes / 60) + " hours")
                    : ""}
                </span>
                <strong>{Math.max(0, 100 - w.usedPercent)}% remaining</strong>
              </div>
              <progress max="100" value={Math.max(0, 100 - w.usedPercent)} />
              <small>
                {w.resetsAt
                  ? "Resets " +
                    new Date(
                      typeof w.resetsAt === "number"
                        ? w.resetsAt * 1000
                        : w.resetsAt,
                    ).toLocaleString()
                  : ""}
              </small>
            </div>
          ))
        ) : (
          <>
            {p.id === "cursor" && (
              <p
                className="cursor-reset"
                title="Assumed noon local time on the 14th of each month"
              >
                {cursorResetLabel(cursorMonthlyReset(now))}
              </p>
            )}
            <div className="unavailable">
              Quota information unavailable through this integration
            </div>
          </>
        )}
        {p.note && <p className="muted small">{p.note}</p>}
        {p.id === "claude" && (
          <ClaudeResets onRefresh={refreshProviders} refreshing={busy} />
        )}
        {p.id === "cursor" && (
          <div className="confirmation">
            <a href="https://cursor.com/dashboard" target="_blank" rel="noreferrer">
              Open Cursor spending settings ↗
            </a>
            <button
              className="secondary"
              onClick={action(async () => {
                const r = await api("/api/providers/cursor/confirm", {
                  disabled: true,
                });
                setState((s) => ({ ...s, providers: r.providers }));
              })}
            >
              I’ve verified on-demand usage is off
            </button>
            <small>
              This confirmation stays with the signed-in Cursor account. Model
              responses are not billing proof.
            </small>
            <button
              className="secondary"
              onClick={action(async () => {
                const r = await api("/api/providers/cursor/enabled", {
                  enabled: false,
                });
                setState((s) => ({
                  ...s,
                  cursorEnabled: r.cursorEnabled,
                  providers: r.providers,
                }));
              })}
            >
              Turn off Cursor
            </button>
          </div>
        )}
        <div className="capability-list">
          <span>
            {p.capabilities?.nativeResume === false
              ? "Harness transcript"
              : "Native sessions"}
          </span>
          {p.capabilities?.nativeSubagents && <span>Native subagents</span>}
          <span>
            {p.capabilities?.effort
              ? "Effort controls"
              : p.id === "openrouter"
                ? "Model defaults"
                : "Fixed effort presets"}
          </span>
        </div>
      </section>
      {p.id === "openrouter" && (
        <OpenRouterSettings
          onChanged={async () => {
            const next = await api("/api/state");
            setState((prior) => ({ ...prior, providers: next.providers }));
          }}
        />
      )}
    </>
  );
}

function CursorOff({ busy, action, setState }) {
  return (
    <section className="connection cursor">
      <header>
        <span className="provider-dot cursor" />
        <h3>Cursor</h3>
        <span className="badge off">Turned off</span>
      </header>
      <p className="muted small">
        Cursor is hidden from the header and agent menus and does not run.
        Earlier Cursor chats stay readable and continue on another agent.
      </p>
      <button
        className="secondary"
        disabled={busy}
        onClick={action(async () => {
          const r = await api("/api/providers/cursor/enabled", { enabled: true });
          setState((s) => ({
            ...s,
            cursorEnabled: r.cursorEnabled,
            providers: r.providers,
          }));
        })}
      >
        Turn on
      </button>
    </section>
  );
}

function SoundSettings({ turnSound, soundEnabled, setSoundEnabled }) {
  return (
    <section className="sound-settings">
      <h3>Sounds</h3>
      <label>
        <input
          type="checkbox"
          checked={soundEnabled}
          aria-describedby="sound-settings-help"
          onChange={(e) => {
            turnSound.setEnabled(e.target.checked);
            setSoundEnabled(e.target.checked);
          }}
        />
        Play a sound when an agent finishes
      </label>
      <p id="sound-settings-help">
        A soft chime for completed turns in any chat. Saved in this browser.
      </p>
      <button className="secondary" onClick={() => turnSound.preview()}>
        Preview sound
      </button>
    </section>
  );
}

function HistorySettings({ state, setState, report }) {
  const [saving, setSaving] = useState(false);
  return (
    <section className="history-settings">
      <h3>Conversation history</h3>
      <label>
        History for new conversations
        <select
          value={state.settings?.defaultHistoryScope ?? "all"}
          disabled={saving}
          aria-describedby="history-settings-help"
          onChange={(e) => {
            setSaving(true);
            api("/api/settings", { defaultHistoryScope: e.target.value }, "PATCH")
              .then((settings) => setState((s) => ({ ...s, settings })))
              .catch(report)
              .finally(() => setSaving(false));
          }}
        >
          <option value="none">This conversation</option>
          <option value="project">This project</option>
          <option value="all">All projects</option>
        </select>
      </label>
      <p id="history-settings-help">
        Choose which saved conversations agents can search. Saved on this host
        and applied to new conversations. Existing conversations keep their
        current history access.
      </p>
    </section>
  );
}

function DataSettings({ state, action, report, refresh }) {
  const [importing, setImporting] = useState(false);
  return (
    <section className="remote-settings">
      <h3>Remote access</h3>
      <p>
        {state.remoteOrigin ? (
          <>
            Private remote address:{" "}
            <a href={state.remoteOrigin}>{state.remoteOrigin}</a>
          </>
        ) : (
          "This host is currently available only on this computer. Secure remote access setup is pending."
        )}
      </p>
      <button
        className="secondary"
        onClick={action(async () => {
          const b = await api("/api/backup", {});
          report({ message: "Backup saved on the Windows host: " + b.path }, "info");
        })}
      >
        Back up workspace
      </button>
      <button
        className="secondary"
        disabled={importing}
        onClick={action(async () => {
          setImporting(true);
          try {
            const result = await api("/api/history/import", {});
            await refresh();
            report(
              {
                message: result.imported
                  ? `Imported ${result.imported} conversations from Cursor, Codex, and Claude.`
                  : "No new local conversations to import.",
              },
              "info",
            );
          } finally {
            setImporting(false);
          }
        })}
      >
        {importing ? "Importing…" : "Import local conversations"}
      </button>
      <a className="export-link" href="/api/export" download>
        Export conversation history ↓
      </a>
    </section>
  );
}
