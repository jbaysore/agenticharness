import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./components.jsx";
import {
  raisePercent,
  reloadPercent,
  restartPercent,
  stepPercents,
} from "./restart-steps.mjs";

const storageKey = "harness.restart-progress.v1";
const restarting = (status) => ["restarting", "recovering"].includes(status);
const steps = [
  { id: "backup", label: "Back up workspace", icon: "archive" },
  { id: "restart", label: "Restart Harness", icon: "refresh" },
  { id: "reload", label: "Reload chats", icon: "chat" },
];
const restartMessages = {
  backup: "Harness is backing up your workspace before switching versions.",
  restart: "Waiting to reconnect to Harness on your Windows computer.",
  reload: "Harness is available. Reloading your chats and workspace.",
  recovering: "Harness is restoring the previous version. Waiting to reconnect.",
  waiting: "The update will wait until Harness can restart safely.",
  failed: "Harness stopped applying the update. Your workspace is reopening.",
};
export function readPendingRestart() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (!saved?.id || !["restarting", "recovering", "waiting", "failed"].includes(saved.status))
      return null;
    const phase = steps.some((step) => step.id === saved.phase) ? saved.phase : "restart";
    return { ...saved, phase };
  } catch {
    return null;
  }
}
function savePending(value) {
  try {
    if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
    else sessionStorage.removeItem(storageKey);
  } catch {
    /* Feedback still works for this page if storage is unavailable. */
  }
}

function RestartSteps({ phase, recovering, percents }) {
  const active = steps.findIndex((step) => step.id === phase);
  const shown = stepPercents(phase, percents);
  return (
    <ol className="restart-steps" role="list" aria-label="Restart stages">
      {steps.map(({ id, icon, label }, index) => {
        const state = index < active ? "complete" : index === active ? "active" : "pending";
        const restoring = recovering && id === "restart";
        return (
          <li
            key={id}
            className="restart-step"
            data-state={state}
            aria-current={state === "active" ? "step" : undefined}
          >
            <span className="restart-step-icon">
              <Icon name={state === "complete" ? "check" : restoring ? "back" : icon} />
            </span>
            <div>
              <span className="restart-step-label">
                {restoring ? "Restore previous version" : label}
              </span>
              <span className="restart-step-state">
                {{ complete: "Complete", active: "In progress", pending: "Pending" }[state]}
                {" · "}
                {shown[id]}%
              </span>
              <span
                className="restart-step-bar"
                role="progressbar"
                aria-label={restoring ? "Restore previous version" : label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={shown[id]}
              >
                <span style={{ width: shown[id] + "%" }} />
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function RestartVersions({ activeRevision, target }) {
  const versions = target === activeRevision
    ? [["Version", target]]
    : [["Current version", activeRevision], ["Update version", target]];
  const known = versions.filter(([, revision]) => typeof revision === "string" && revision);
  if (!known.length) return null;
  return (
    <dl className="restart-versions">
      {known.map(([label, revision]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd><code title={revision}>{revision.slice(0, 7)}</code></dd>
        </div>
      ))}
    </dl>
  );
}

function RestartDialog({ pending }) {
  const { status, phase, activeRevision, target } = pending;
  const recovering = status === "recovering";
  const halted = status === "waiting" || status === "failed";
  const title = {
    restarting: "Harness is restarting",
    recovering: "Restoring Harness",
    waiting: "Update is waiting",
    failed: "Update stopped",
  }[status];
  const announcement = halted || (recovering && phase === "restart") ? status : phase;
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current,
      previous = document.activeElement;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="modal restart-progress-modal"
      aria-labelledby="restart-progress-title"
      aria-describedby="restart-progress-note"
      tabIndex={-1}
      onCancel={(event) => event.preventDefault()}
    >
      <header>
        <h2 id="restart-progress-title">{title}</h2>
      </header>
      <p className="restart-progress-status" role="status">
        {restartMessages[announcement]}
      </p>
      {!halted && (
        <RestartSteps phase={phase} recovering={recovering} percents={pending.percents} />
      )}
      <RestartVersions activeRevision={activeRevision} target={target} />
      <p id="restart-progress-note">Your chats and drafts are saved. This window closes automatically.</p>
    </dialog>,
    document.body,
  );
}

// A per-tab marker keeps the dialog visible across the client reload. A status
// event alone cannot dismiss it: the new client and its workspace must be ready.
export function useRestartProgress({ restart, ready, ensureReady, onDismiss }) {
  const [pending, setPending] = useState(readPendingRestart);
  const marker = useRef(pending);
  const updatePending = useCallback((next) => {
    marker.current = next;
    savePending(next);
    setPending(next);
  }, []);
  const { id, status, gated, activeRevision, target, progress, hostInstance } = restart ?? {};
  const check = useRef(ensureReady);
  check.current = ensureReady;
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useLayoutEffect(() => {
    if (!id) return;
    const previous = marker.current?.id === id ? marker.current : null;
    const versions = {
      id,
      activeRevision: previous?.activeRevision || activeRevision,
      target: target || previous?.target,
    };
    if (gated || restarting(status)) {
      const phase = restarting(status) ? "restart" : "backup";
      updatePending({
        ...previous,
        ...versions,
        openedAt: previous?.openedAt ?? Date.now(),
        hostInstance: previous?.hostInstance ?? hostInstance,
        status: status === "recovering" ? "recovering" : "restarting",
        phase: phase === "restart" && previous?.phase === "reload" ? "reload" : phase,
        percents: phase === "backup"
          ? raisePercent(previous?.percents, "backup", progress)
          : previous?.percents,
      });
    } else if (previous && status === "waiting") {
      updatePending({ ...previous, ...versions, status: "waiting" });
    } else if (previous && status === "failed") {
      updatePending({
        ...previous,
        ...versions,
        status: previous.phase === "backup" ? "failed" : "recovering",
      });
    }
  }, [id, status, gated, activeRevision, target, progress, hostInstance, updatePending]);
  useEffect(() => {
    if (!pending) return;
    let cancelled = false,
      timer;
    const workspaceLoading = () => {
      const current = marker.current;
      if (!cancelled && current?.id === pending.id && current.phase !== "reload")
        updatePending({ ...current, phase: "reload" });
    };
    // Readings only count for the step the dialog is on, and never lower it.
    const current = () => {
      const value = marker.current;
      return !cancelled && value?.id === pending.id ? value : null;
    };
    const report = {
      health(health) {
        const value = current();
        if (!value) return;
        if (value.phase === "backup") {
          if (health.reachable && health.instanceId && !value.hostInstance)
            updatePending({ ...value, hostInstance: health.instanceId });
          return;
        }
        if (value.phase !== "restart") return;
        const percents = raisePercent(value.percents, "restart",
          restartPercent(health, { instanceId: value.hostInstance, sawDown: value.sawDown }));
        const sawDown = Boolean(value.sawDown || !health.reachable);
        if (percents !== value.percents || sawDown !== Boolean(value.sawDown))
          updatePending({ ...value, sawDown, percents });
      },
      reload(done, total) {
        const value = current();
        if (value?.phase !== "reload") return;
        const percents = raisePercent(value.percents, "reload", reloadPercent(done, total));
        if (percents !== value.percents) updatePending({ ...value, percents });
      },
      verifiedHost(host) {
        const value = current();
        if (value) updatePending({
          ...value, phase: "reload",
          verifiedHost: { instanceId: host.instanceId, build: host.build, revision: host.revision },
        });
      },
    };
    const poll = async () => {
      try {
        if (await check.current(workspaceLoading, ready, report, current())) {
          if (cancelled) return;
          const value = current();
          if (Number.isFinite(value?.openedAt)) performance.mark("harness:restart-modal-dismissed", {
            detail: { requestId: value.id, elapsedMs: Date.now() - value.openedAt },
          });
          updatePending(null);
          dismiss.current?.();
          return;
        }
      } catch {
        /* Keep the dialog up while HTTP and SSE reconnect. */
      }
      if (!cancelled) timer = setTimeout(poll, 1000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pending?.id, id, status, gated, ready, updatePending]);
  return pending ? <RestartDialog pending={pending} /> : null;
}
