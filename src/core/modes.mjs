import { isBrowserTool } from "./browser.mjs";

// How a turn runs. default works as usual. ask answers questions and cannot
// change the project. plan proposes work before changing anything. goal keeps
// working until the message's condition is met.
export const CHAT_MODES = ["default", "ask", "plan", "goal"];

export const modeSuggestionTool = {
  name: "suggest_mode",
  description:
    "Suggest a more appropriate chat mode for the current task. Explain why; for Goal, include a concrete objective. Always waits for the user's manual approval, including under Auto-review or Override. Approval resumes this task in the chosen mode; a decline keeps the current mode. Do not repeat a declined suggestion unless the user's needs change.",
  inputSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: CHAT_MODES },
      reason: { type: "string", minLength: 1, maxLength: 4000 },
      objective: {
        type: "string",
        minLength: 1,
        maxLength: 250000,
        description:
          "Required for Goal: the condition to work until it is met.",
      },
    },
    required: ["mode", "reason"],
    additionalProperties: false,
  },
};

export const MODE_SUGGESTION_INSTRUCTIONS = `You may call suggest_mode when another chat mode would better suit the current task: Default performs work normally; Ask answers read-only questions; Plan proposes work before implementation; Goal keeps working until a concrete condition is met. Explain the benefit and include the objective for Goal. Harness always asks the user to approve a mode suggestion manually, even under Auto-review or Override. Stay within the current mode until approved; after a decline, continue in the current mode and do not repeat the suggestion unless the user's needs change. Changing modes does not approve a proposed plan or expand the user's task scope.`;

// Goal stays on until the objective is met. The agent is not offered a way out.
export const GOAL_INSTRUCTIONS = `Goal mode: stay in Goal until the objective is met. Do not suggest another mode and do not enter plan mode. An active Goal is not a completion watcher for native background processes. Register watch_command, watch_pull_request, watch_file, or watch_github_ci and yield_to_watch to let the host wait. Keep waiting or polling any other required work during the active turn; do not end a turn expecting an unregistered process to resume the Goal. You may ask a question when only the user can decide. Harness shows it for 60 seconds. If nobody answers, choose the path that best completes the objective and continue, and do not ask that question again. A permission request that needs the user is declined so you can continue without it. Never ask the owner for an action or a decision in plain text; use pause_for_owner for owner actions and ask_user for choices. Set ask_user answer to choice for a decision, text when you need a specific written output, and done only when confirmation that an action is finished is enough. A text question shows a field for that output. A done question shows I've done this. When the objective is blocked on an action only the owner can perform, such as merging a pull request or running a command on a machine you cannot reach, call pause_for_owner, then stop. It keeps this request's pending watchers with resumeOn complete armed, so when you need the owner and are also waiting on a watcher, call pause_for_owner instead of yield_to_watch; whichever answers first resumes the Goal. Its statement leads with a one-line action, then the exact command, URL, or steps, including where to run a command. Put a command in a fenced code block. Do not tell the owner to find that in a file, runbook, or earlier message. A file link may add context; it cannot be the only way to get the command. Do not recap progress or reasoning. Set expects to done, or omit it, when confirmation is enough. Set expects to text and a short prompt when you need a specific output such as a code, URL, or pasted result; that card collects the value and has no I've done this button. That pauses the Goal without further model calls. When they confirm it is done, deny, choose Other with a reason, or send the requested value, the Goal resumes with that answer. A Goal ask_user still times out after 60 seconds, so an action the owner must leave to perform uses pause_for_owner with expects set to match. Never yield_to_watch on a pull request that needs the owner to merge; call pause_for_owner instead, and the watch stays armed. Do not use pause_for_owner for a choice you can make, a timed question, or to wait only on CI or a background process.`;

// The message a resumed Goal's turn starts with when the user adds none.
export const GOAL_RESUME_TEXT =
  "Resume the paused goal. Pick up from this session's saved progress and do not repeat completed work.";
// Messages Harness itself sends on the user's behalf (Goal resumes, usage
// continuations). They are stored as user messages, but the user wrote none
// of them: they are never a correction or a request from the user.
const HARNESS_PROMPT =
  /^(?:Included usage (?:ran out on|has reset)\b|The paused goal moves from )/;
export const harnessPrompt = (text) =>
  text.startsWith(GOAL_RESUME_TEXT) || HARNESS_PROMPT.test(text);

// The user message stored when a usage stop continues on another provider.
// The host still attaches the usual transcript handoff.
export function usageContinuationText({ from, mode, objective } = {}) {
  const who = from || "the previous provider";
  const base = `Included usage ran out on ${who}. Continue this task from the latest progress. Do not repeat completed work. Inspect the repository before assuming what already changed.`;
  if (mode === "goal" && objective)
    return `${base}\n\nThe goal is still:\n${objective}`;
  if (mode === "ask" || mode === "plan")
    return `${base}\n\nStay in ${mode} mode.`;
  return base;
}
// The user message stored when a paused Goal moves to another provider.
export function goalSwitchText({ from, objective } = {}) {
  const who = from || "the previous provider";
  const base = `The paused goal moves from ${who} to you. Continue it from the latest progress. Do not repeat completed work. Inspect the repository before assuming what already changed.`;
  return objective ? `${base}\n\nThe goal is still:\n${objective}` : base;
}
// What the new provider's Goal is set to. The saved objective stays intact;
// the extra line is only the prompt that asks the new provider to pick up.
// The same provider continues its own session once included usage is back.
export function usageResetResumeText({ mode, objective } = {}) {
  const base =
    "Included usage has reset. Continue this task from the latest progress in this session. Do not repeat completed work. Inspect the repository before assuming what already changed.";
  if (mode === "goal" && objective)
    return `${base}\n\nThe goal is still:\n${objective}`;
  if (mode === "ask" || mode === "plan")
    return `${base}\n\nStay in ${mode} mode.`;
  return base;
}

export function usageGoalPrompt({ from, objective, fallback } = {}) {
  const who = from || "the previous provider";
  const line = `Included usage ran out on ${who}. Continue this goal from the latest progress and do not repeat completed work.`;
  if (objective) return `${objective}\n\n${line}`;
  return fallback || line;
}

export const GOAL_QUESTION_TIMEOUT_MS = 60_000;
export const GOAL_QUESTION_LIMIT = 3;
export const GOAL_QUESTION_TIMEOUT =
  "The user did not answer in time. This is not a refusal of the goal. Choose the path that best completes the objective and continue.";

export function questionKey(request) {
  const text = (request?.questions ?? [])
    .map((q) => String(q.question ?? q.header ?? q.prompt ?? "").trim())
    .filter(Boolean)
    .join("\n");
  return text || String(request?.title ?? "").trim();
}

export function goalQuestionAnswers(questions = []) {
  return Object.fromEntries(
    questions.map((q, index) => [
      q.id ?? q.question ?? q.header ?? `question-${index + 1}`,
      GOAL_QUESTION_TIMEOUT,
    ]),
  );
}

export function checkMode(mode, provider) {
  if (!CHAT_MODES.includes(mode))
    throw new Error("Choose the default, ask, plan or goal mode");
  if (mode === "goal" && provider === "cursor")
    throw new Error("Cursor has no goal mode. Choose Codex or Claude Code.");
  if (mode === "goal" && provider === "openrouter")
    throw new Error("OpenRouter supports Default, Ask and Plan. Choose Codex or Claude Code for Goal mode.");
}

export const ASK_INSTRUCTIONS = `Ask mode: this turn is read-only. Answer questions and explain how the project works. You may read and search files, and you may use read-only history and browser tools. Creating, editing, or deleting files, running commands, landing commits, and changing a page are unavailable. You may suggest a mode change with suggest_mode; stay in Ask mode unless the user approves it.`;

export const ASK_DENY =
  "Ask mode is read-only. This action is unavailable. Use read and search tools to answer the question.";

// Host tools that cannot change the project. Browser tools are decided from
// the read-only flag on each tool, because their names change with Playwright.
const ASK_HOST_TOOLS = new Set([
  "history_search",
  "history_read",
  "memory_search",
  "memory_read",
  "workspace_activity",
  "rename_chat",
  "suggest_mode",
  "ask_user",
  "consult",
  "delegate_read",
  "delegate_locate",
  "watch_github_ci",
  "watch_pull_request",
  "watch_file",
  "list_watches",
  "cancel_watch",
]);

export function askHostAllowed(name) {
  return ASK_HOST_TOOLS.has(name);
}

// Claude Code has no Ask mode. These built-in tools are the read-only set,
// and canUseTool denies anything else, including a tool added later.
export const CLAUDE_ASK_TOOLS = [
  "Read",
  "Grep",
  "Glob",
  "WebFetch",
  "WebSearch",
  "AskUserQuestion",
];

export function claudeAskAllowed(name, tools = []) {
  if (CLAUDE_ASK_TOOLS.includes(name)) return true;
  const mcp = /^mcp__harness__(.+)$/.exec(String(name));
  if (!mcp) return false;
  const host = mcp[1];
  return (
    askHostAllowed(host) ||
    (isBrowserTool(host) && tools.some((tool) => tool.name === host))
  );
}
