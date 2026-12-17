import React, { useState } from "react";
import { api } from "./api.mjs";
import { Modal } from "./components.jsx";
import { providerStatusLabel } from "./status.mjs";
import {
  WORKER_PROVIDERS,
  workerAvailability,
  workerKey,
} from "../core/rules.mjs";
import {
  cursorReviewer,
  reviewerModel,
  reviewProviders,
  reviewSettings,
} from "../core/review-policy.mjs";

const parse = (value) => {
  const cut = value.indexOf("|");
  return cut < 0
    ? null
    : { provider: value.slice(0, cut), model: value.slice(cut + 1) };
};

function WorkerPicker({
  label,
  empty,
  worker,
  exclude,
  providers,
  onChange,
  providerIds = WORKER_PROVIDERS,
  availability = workerAvailability,
  showIds = false,
}) {
  const offered = providers.filter((p) => providerIds.includes(p.id)),
    model = offered
      .find((p) => p.id === worker?.provider)
      ?.models?.find((m) => m.id === worker.model),
    provider = providers.find((p) => p.id === worker?.provider),
    status = worker && availability(worker, providers);
  return (
    <div className="rule-worker">
      <label>
        {label}
        <select
          aria-label={label}
          value={worker ? workerKey(worker) : ""}
          onChange={(e) => {
            const next = parse(e.target.value);
            onChange(next && { ...next, effort: null });
          }}
        >
          <option value="">{empty}</option>
          {worker && (!model || model.disabled) && (
            <option value={workerKey(worker)}>
              {worker.model} · no longer offered
            </option>
          )}
          {offered.map((p) => (
            <optgroup label={p.name} key={p.id}>
              {p.models
                ?.filter((m) => !m.disabled)
                .map((m) => {
                  const value = p.id + "|" + m.id;
                  return (
                    <option
                      key={m.id}
                      value={value}
                      disabled={value === exclude}
                    >
                      {p.name} · {m.name}
                      {showIds ? ` (${m.resolvedModel ?? m.id})` : ""}
                    </option>
                  );
                })}
            </optgroup>
          ))}
        </select>
      </label>
      {model?.efforts?.length > 0 && (
        <label>
          Effort
          <select
            aria-label={label + " effort"}
            value={worker.effort ?? ""}
            onChange={(e) =>
              onChange({ ...worker, effort: e.target.value || null })
            }
          >
            <option value="">Provider default</option>
            {worker.effort && !model.efforts.includes(worker.effort) && (
              <option value={worker.effort}>
                {worker.effort} · no longer offered
              </option>
            )}
            {model.efforts.map((effort) => (
              <option key={effort} value={effort}>
                {effort[0].toUpperCase() + effort.slice(1)}
              </option>
            ))}
          </select>
        </label>
      )}
      {status && (
        <p className={"rule-status" + (status.available ? "" : " blocked")}>
          <span className="badge">
            {status.available ? "Available" : providerStatusLabel(provider)}
          </span>
          {status.reason}
        </p>
      )}
    </div>
  );
}

function ReviewScopeSettings({ value, providers, onChange, plan = false }) {
  const label = plan ? "Plan review" : "Auto-review",
    route = (planner) => {
      const reasons = [];
      for (const id of reviewProviders(
        plan ? { plan: value } : value,
        plan ? "plan" : "action",
        planner,
      )) {
        try {
          const reviewer = cursorReviewer(providers, value[id], id);
          return `${reviewer.name}${reviewer.effort ? ` · ${reviewer.effort} effort` : ""}. ${reasons.join(" ")}`;
        } catch (error) {
          reasons.push(error.message);
        }
      }
      return `No reviewer is available; ${plan ? "the review will report an error" : "actions will be declined automatically"}. ${reasons.join(" ")}`;
    };
  return (
    <section className="connection">
      <header>
        <h3>{plan ? "Independent plan review" : "Auto-review"}</h3>
      </header>
      <p>
        {plan
          ? "A second opinion when you choose Get independent review on a plan. Its advice stays with you until you send it to the agent."
          : "Reviews agent commands, edits and browser actions. It asks you only for a managerial choice the task did not already settle."}
      </p>
      <div className="rule-worker">
        <label>
          {label} provider
          <select
            aria-label={`${label} provider`}
            value={value.primaryProvider}
            onChange={(e) =>
              onChange({ ...value, primaryProvider: e.target.value })
            }
          >
            {plan && (
              <option value="independent">
                Different provider from the planner
              </option>
            )}
            <option value="codex">Codex</option>
            <option value="claude">Claude Code</option>
          </select>
        </label>
      </div>
      {["codex", "claude"].map((id) => {
        const automatic = reviewerModel(providers, id, null);
        return (
          <WorkerPicker
            key={id}
            label={`${label} ${id === "codex" ? "Codex" : "Claude Code"} model`}
            empty={
              automatic
                ? `Provider default: ${automatic.name ?? automatic.id} (${automatic.resolvedModel ?? automatic.id})`
                : "Provider default (no models available)"
            }
            worker={value[id] && { provider: id, ...value[id] }}
            providers={providers}
            providerIds={[id]}
            availability={workerAvailability}
            showIds
            onChange={(next) =>
              onChange({
                ...value,
                [id]: next && { model: next.model, effort: next.effort },
              })
            }
          />
        );
      })}
      <label className="rule-toggle">
        <input
          type="checkbox"
          aria-label={`Use ${plan ? "plan review" : "Auto-review"} fallback`}
          checked={value.fallbackEnabled}
          onChange={(e) =>
            onChange({ ...value, fallbackEnabled: e.target.checked })
          }
        />
        Try the other provider if the first cannot complete
      </label>
      <p className="rule-route" role="status">
        {plan && value.primaryProvider === "independent" ? (
          <>
            Codex or Cursor plan: {route("codex")}
            <br />
            Claude Code plan: {route("claude")}
          </>
        ) : (
          route()
        )}
      </p>
    </section>
  );
}

export function ReviewerSettings({ value, providers, onChange }) {
  return (
    <div className="reviewer-settings">
      <h3>Reviewing agents</h3>
      <p>
        Choose a provider, model and effort for each type of review. Reviews use
        your included subscription usage.
      </p>
      <ReviewScopeSettings
        value={value}
        providers={providers}
        onChange={onChange}
      />
      <ReviewScopeSettings
        plan
        value={value.plan}
        providers={providers}
        onChange={(plan) => onChange({ ...value, plan })}
      />
      <p className="muted small">
        Pinned choices stay fixed until you change them. Saving applies to the
        next review, including during an active turn. Fallback runs only when a
        reviewer cannot complete; a completed decision or plan review is final.
        API billing and paid extra usage remain disabled.
      </p>
    </div>
  );
}

export function ReviewerSettingsForm({ rules, providers, onSaved }) {
  const [review, setReview] = useState(() => reviewSettings(rules.review)),
    [saving, setSaving] = useState(false),
    [notice, setNotice] = useState(null);
  return (
    <form
      className="rules-form"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setNotice(null);
        try {
          await api("/api/rules", { review }, "PATCH");
          await onSaved();
          setNotice({
            text: "Saved. Reviewer choices apply to the next review.",
          });
        } catch (error) {
          setNotice({ text: error.message, failed: true });
        } finally {
          setSaving(false);
        }
      }}
    >
      <ReviewerSettings
        value={review}
        providers={providers}
        onChange={setReview}
      />
      <button className="primary" disabled={saving} type="submit">
        {saving ? "Saving…" : "Save reviewing agents"}
      </button>
      {notice && (
        <p
          className={notice.failed ? "error-text" : "muted small"}
          role={notice.failed ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}
    </form>
  );
}

export function RulesModal({ rules, providers, onSaved, onClose }) {
  const [instructions, setInstructions] = useState(rules.instructions),
    [review, setReview] = useState(() => reviewSettings(rules.review)),
    [consult, setConsult] = useState(rules.consult?.enabled ?? false),
    [saving, setSaving] = useState(false),
    [notice, setNotice] = useState(null);
  const save = async () => {
    setSaving(true);
    setNotice(null);
    try {
      await api(
        "/api/rules",
        {
          instructions,
          review,
          consult: { enabled: consult },
        },
        "PUT",
      );
      await onSaved();
      setNotice({
        text: "Saved. Reviewer choices apply to the next review; other rules apply to new turns.",
      });
    } catch (error) {
      setNotice({ text: error.message, failed: true });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title="Agent rules" wide onClose={onClose}>
      <p>
        Standing rules every agent receives at the start of each turn, in every
        project.
      </p>
      <form
        className="rules-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <section className="connection">
          <header>
            <h3>Instructions for every agent</h3>
          </header>
          <p>Given to Codex, Claude Code and Cursor chats as written.</p>
          <textarea
            aria-label="Instructions for every agent"
            placeholder="For example: keep answers short, and ask before adding a dependency."
            maxLength={8000}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </section>
        <ReviewerSettings
          value={review}
          providers={providers}
          onChange={setReview}
        />
        <section className="connection">
          <header>
            <h3>Ask the other provider for a second opinion</h3>
            <label className="rule-toggle">
              <input
                type="checkbox"
                aria-label="Ask the other provider for a second opinion"
                checked={consult}
                onChange={(e) => setConsult(e.target.checked)}
              />
              {consult ? "On" : "Off"}
            </label>
          </header>
          <p>
            Claude and Codex can consult each other once per turn when you ask
            or after two different approaches fail. The other provider uses its
            Independent plan review model and subscription usage. It can read
            your first and latest messages, the question, summary and selected
            files or diff. It can search the repository. It cannot edit files or
            run commands.
          </p>
        </section>
        {notice && (
          <p
            className={notice.failed ? "error-text" : "muted small"}
            role={notice.failed ? "alert" : "status"}
          >
            {notice.text}
          </p>
        )}
        <button className="primary" disabled={saving}>
          {saving ? "Saving…" : "Save rules"}
        </button>
      </form>
    </Modal>
  );
}
