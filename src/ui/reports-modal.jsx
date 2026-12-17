import React, { useEffect, useState } from "react";
import { api } from "./api.mjs";
import { Modal } from "./components.jsx";
import { DETECTORS } from "../core/failure-detectors.mjs";

const count = (n) => Number(n ?? 0).toLocaleString("en-US");
const day = (at) => (at ? new Date(at).toLocaleDateString() : "");
const STATUS = {
  mining: "Reading history",
  ready: "Ready to group",
  running: "Grouping",
  done: "Done",
  failed: "Not finished",
};

function Example({ example, onOpenChat }) {
  return (
    <li>
      {example.conversationId ? (
        <button
          type="button"
          className="text-button"
          onClick={() => onOpenChat(example.conversationId)}
        >
          {example.title ?? "Open chat"}
        </button>
      ) : null}
      <span className="muted small">{day(example.at)}</span>
      <p className="report-excerpt">{example.excerpt}</p>
    </li>
  );
}

function Preview({ report, worker, busy, onRun }) {
  const { preview } = report;
  const span = preview.window.fromTime
    ? `Since ${day(preview.window.fromTime)}`
    : "All history";
  const environment = preview.environment.reduce((sum, e) => sum + e.count, 0);
  return (
    <section className="connection">
      <header>
        <h3>{span}</h3>
        <span className="muted small">{STATUS[report.status]}</span>
      </header>
      <ul className="report-totals">
        {Object.entries(DETECTORS).map(([key, label]) => (
          <li key={key}>
            <strong>{count(preview.totals[key])}</strong>
            <span>{label}</span>
          </li>
        ))}
      </ul>
      <p className="muted small">
        {count(preview.signatureCount)} signatures. {count(environment)} usage
        limit and billing stops are counted separately and not sent.
        {preview.uncovered
          ? ` ${count(preview.uncovered)} chats are still being indexed and were skipped.`
          : ""}
      </p>
      {!report.result && (
        <>
          <p>
            One pass on {worker.available ? worker.name : "the Auto-review agent"}{" "}
            would read about {count(preview.material.tokens)} tokens:{" "}
            {count(preview.material.included.length)} signatures
            {preview.material.left
              ? `, leaving out the ${count(preview.material.left)} least frequent`
              : ""}
            .
          </p>
          {!worker.available && <p className="error-text">{worker.reason}</p>}
          <div className="skill-actions">
            <button
              type="button"
              className="primary"
              disabled={
                busy ||
                !worker.available ||
                !preview.material.included.length ||
                !["ready", "failed"].includes(report.status)
              }
              onClick={onRun}
            >
              {report.status === "running" ? "Grouping…" : "Run the grouping"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Result({ report, onOpenChat }) {
  const { result, preview } = report;
  const byId = new Map(preview.signatures.map((s) => [s.id, s]));
  return (
    <>
      <p className="muted small">
        Grouped by {result.worker}
        {result.usage
          ? `, ${count(result.usage.input + result.usage.output)} tokens`
          : ""}
        . Counts and links come from the history, not from the model.
      </p>
      <ul className="skill-list">
        {result.groups.map((group) => (
          <li key={group.name}>
            <header>
              <div className="skill-title">
                <strong>{group.name}</strong>
                <span className="muted small">
                  {count(group.count)} moments
                </span>
              </div>
            </header>
            <p>{group.description}</p>
            <p>
              <strong>Proposed fix: </strong>
              {group.fix}
            </p>
            <details>
              <summary>Examples</summary>
              <ul className="report-examples">
                {group.examples.map((example, i) => (
                  <Example key={i} example={example} onOpenChat={onOpenChat} />
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
      {result.unclassified.length > 0 && (
        <details>
          <summary>Not in any group ({result.unclassified.length})</summary>
          <ul className="report-signatures">
            {result.unclassified.map((id) => (
              <li key={id}>
                {count(byId.get(id)?.count)} · {byId.get(id)?.label}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function ReportsModal({ initialId, onOpenChat, onChanged, onClose }) {
  const [list, setList] = useState(null),
    [selected, setSelected] = useState(initialId ?? null),
    [report, setReport] = useState(null),
    [notice, setNotice] = useState(null);
  const load = async (id = selected) => {
    const next = await api("/api/failure-reports");
    setList(next);
    const pick = id ?? next.reports[0]?.id ?? null;
    setSelected(pick);
    setReport(pick ? await api("/api/failure-reports/" + pick) : null);
    return next;
  };
  const act = (fn) => async () => {
    setNotice(null);
    try {
      await fn();
    } catch (error) {
      setNotice(error.message);
    }
  };
  useEffect(() => {
    load().catch((error) => setNotice(error.message));
  }, []);
  // The scan and the model pass run on the host; check back until they end.
  const working = list?.busy || ["mining", "running"].includes(report?.status);
  useEffect(() => {
    if (!working) return;
    const timer = setTimeout(
      () =>
        load()
          .then((next) => !next.busy && onChanged?.())
          .catch((error) => setNotice(error.message)),
      2000,
    );
    return () => clearTimeout(timer);
  }, [working, list, report]);
  const start = act(async () => {
    const created = await api("/api/failure-reports", {});
    await load(created.id);
  });
  const run = act(async () => {
    await api(`/api/failure-reports/${report.id}/run`, {});
    await load(report.id);
  });
  return (
    <Modal title="Failure reports" wide onClose={onClose}>
      <p>
        The host reads chat history for moments where an agent probably went
        wrong: denials, failed or repeated commands and checks, your corrections
        and stops, and interrupted turns or Goals. That reading costs no usage.
        One pass on the Auto-review agent then groups them into causes with a
        proposed fix for each, and you can run it manually or schedule it in Automations. A report
        changes nothing by itself.
      </p>
      <div className="skill-actions">
        <button
          type="button"
          className="primary"
          disabled={!list || working}
          onClick={start}
        >
          {list?.lastAt
            ? "Prepare the next report"
            : "Prepare the first report"}
        </button>
        {list && (
          <span className="muted small">
            {list.lastAt
              ? `Last report ${day(list.lastAt)}.${list.due ? " A new one is due." : ""}`
              : "The first report covers all history."}
          </span>
        )}
      </div>
      {notice && (
        <p className="error-text" role="alert">
          {notice}
        </p>
      )}
      {report?.status === "mining" && (
        <p className="muted" role="status">
          Reading history. On a large archive this takes about a minute.
        </p>
      )}
      {report?.error && (
        <p className="error-text" role="alert">
          {report.error}
        </p>
      )}
      {report?.preview && list && (
        <Preview
          report={report}
          worker={list.worker}
          busy={working}
          onRun={run}
        />
      )}
      {report?.result && <Result report={report} onOpenChat={onOpenChat} />}
      {list?.reports.length > 1 && (
        <details>
          <summary>Earlier reports</summary>
          <ul className="report-signatures">
            {list.reports.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="text-button"
                  onClick={act(() => load(r.id))}
                >
                  {day(r.createdAt)} · {STATUS[r.status]}
                  {r.groups !== null ? ` · ${r.groups} groups` : ""}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Modal>
  );
}
