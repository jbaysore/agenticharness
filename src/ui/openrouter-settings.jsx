import React, { useEffect, useState } from "react";
import { api } from "./api.mjs";

// Matches the host's background refresh, inside its 5-minute catalog TTL.
const MODELS_REFRESH = 4 * 60 * 1000;

export function OpenRouterSettings({ onChanged }) {
  const [settings, setSettings] = useState(null),
    [enabled, setEnabled] = useState(false),
    [consent, setConsent] = useState(false),
    [key, setKey] = useState(""),
    [removeKey, setRemoveKey] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false);
  const load = (value) => {
    setSettings(value);
    setEnabled(value.enabled);
    setConsent(value.dataConsent === true);
  };
  useEffect(() => {
    let alive = true;
    // Re-reading the model list does not discard an unsaved key or checkbox.
    const refreshModels = () =>
      api("/api/providers/openrouter").then(
        (value) => {
          if (alive) setSettings(value);
        },
        () => {},
      );
    api("/api/providers/openrouter").then(
      (value) => {
        if (alive) load(value);
      },
      (e) => {
        if (alive) setError(e.message);
      },
    );
    const timer = setInterval(refreshModels, MODELS_REFRESH);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const run = async (work) => {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await work();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!settings)
    return (
      <section className="openrouter-setup">
        <p role="status">{error || "Loading OpenRouter settings…"}</p>
      </section>
    );
  return (
    <section className="openrouter-setup" aria-label="OpenRouter setup">
      <h3>OpenRouter connection</h3>
      <p>
        Chats offer every model OpenRouter currently serves free with tool
        calling. The list updates on its own. Paid models, paid extras and
        automatic model fallbacks are disabled.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            const value = await api(
              "/api/providers/openrouter",
              {
                revision: settings.revision,
                enabled,
                dataConsent: consent,
                ...(key ? { apiKey: key } : {}),
                ...(removeKey ? { removeKey: true } : {}),
              },
              "PUT",
            );
            load(value);
            setKey("");
            setRemoveKey(false);
            setSaved(true);
            await onChanged?.();
          });
        }}
      >
        <fieldset disabled={busy}>
          <label>
            OpenRouter API key
            <input
              type="password"
              value={key}
              autoComplete="new-password"
              spellCheck={false}
              placeholder={
                settings.keyConfigured
                  ? "Key stored securely · enter a replacement"
                  : "Paste your OpenRouter API key"
              }
              onChange={(e) => {
                setKey(e.target.value);
                setRemoveKey(false);
                setSaved(false);
              }}
            />
          </label>
          <p className="muted small">
            The key stays in Windows-protected storage on this PC. It is
            excluded from chat exports and database backups.
          </p>
          {settings.keyConfigured && (
            <label className="openrouter-check">
              <input
                type="checkbox"
                checked={removeKey}
                onChange={(e) => {
                  setRemoveKey(e.target.checked);
                  setKey("");
                }}
              />
              Remove stored key when saving
            </label>
          )}
          <label className="openrouter-check">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => {
                setConsent(e.target.checked);
                if (!e.target.checked) setEnabled(false);
              }}
            />
            I authorize sending OpenRouter chats' prompts, permitted
            project-file content and attachments to OpenRouter and the selected
            model's hosting providers. File edits and commands still follow
            Harness permissions.
          </label>
          <label className="openrouter-check">
            <input
              type="checkbox"
              checked={enabled}
              disabled={!consent}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Enable OpenRouter
          </label>
          <p className="muted small">
            Changing consent or credentials stops active OpenRouter turns.
          </p>
          <button className="primary" type="submit">
            {busy ? "Working…" : "Save connection"}
          </button>
        </fieldset>
      </form>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {saved && <p role="status">OpenRouter settings saved.</p>}
      {settings.enabled && (
        <div className="openrouter-available">
          <strong>Free models available now ({settings.models.length})</strong>
          {settings.models.length ? (
            <ul className="openrouter-model-list">
              {settings.models.map((model) => (
                <li key={model.id}>
                  {model.name} <code>{model.id}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              {settings.catalogAt
                ? "OpenRouter has no free model with a working tool-calling host right now."
                : "Checking OpenRouter's current free models…"}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
