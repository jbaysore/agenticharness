// Harness-wide rules the user sets once and every agent receives.
import { reviewSettings, validateReviewSettings } from "./review-policy.mjs";

const RULES_KEY = "agent-rules";
// Providers the host can run as a reviewer.
export const WORKER_PROVIDERS = ["claude", "codex"];
const MAX_INSTRUCTIONS = 8000;

export const workerKey = (worker) => worker.provider + "|" + worker.model;
const catalogModel = (worker, providers) =>
  providers
    .find((p) => p.id === worker.provider)
    ?.models?.find((m) => m.id === worker.model);

export function readRules(store) {
  const saved = store.setting(RULES_KEY) ?? {};
  return {
    instructions:
      typeof saved.instructions === "string" ? saved.instructions : "",
    review: reviewSettings(saved.review),
    consult: { enabled: saved.consult?.enabled === true },
  };
}

// What the user submits is checked against the live model lists before saving.
export function saveReviewSettings(store, input, providers) {
  const current = readRules(store),
    rules = {
      ...current,
      review: validateReviewSettings(input, providers, current.review),
    };
  store.setting(RULES_KEY, rules);
  return rules;
}

export function saveRules(store, input, providers) {
  if (!input || typeof input !== "object")
    throw new Error("Rules must be an object");
  const instructions = input.instructions ?? "";
  if (
    typeof instructions !== "string" ||
    instructions.length > MAX_INSTRUCTIONS
  )
    throw new Error(
      `Instructions must be text of at most ${MAX_INSTRUCTIONS.toLocaleString("en-US")} characters`,
    );
  const rules = {
    instructions,
    review: Object.hasOwn(input, "review")
      ? validateReviewSettings(input.review, providers, readRules(store).review)
      : readRules(store).review,
    consult: { enabled: input.consult?.enabled === true },
  };
  store.setting(RULES_KEY, rules);
  return rules;
}

// A model can run when its provider could run a chat turn right now.
export function workerAvailability(worker, providers) {
  const provider = providers.find((p) => p.id === worker.provider);
  if (!provider?.connected)
    return {
      available: false,
      reason:
        provider?.blockReason ??
        `${provider?.name ?? worker.provider} is not connected`,
    };
  if (provider.blockReason)
    return { available: false, reason: provider.blockReason };
  const model = catalogModel(worker, providers);
  if (!model || model.disabled)
    return {
      available: false,
      reason: `${provider.name} no longer offers ${worker.model}`,
    };
  return { available: true, reason: null };
}

export function standingInstructions(rules) {
  if (!rules.instructions.trim()) return "";
  return (
    "Standing instructions from the user for every agent in this workspace:\n" +
    rules.instructions.trim()
  );
}
