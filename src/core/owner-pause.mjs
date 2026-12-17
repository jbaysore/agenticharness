import { DENIAL_RECOVERY } from "./denials.mjs";

export const OWNER_PAUSE_STATEMENT_MAX = 8000;

export const ownerPauseTool = {
  name: "pause_for_owner",
  description:
    "Pause this Goal until the owner finishes something only they can do, such as merging a pull request or running a command on a machine you cannot reach. The first line is the action. The following lines must contain the exact command, URL, or steps, including where to run a command. Put a command in a fenced code block. Do not tell the owner to copy it from a file, runbook, or earlier message. A file link may add context; it cannot be the only way to get the command. Set expects to done, or omit it, when confirmation that the action is finished is enough. Set expects to text and prompt to a short field label when you need a specific output, such as a code, URL, or pasted result. A text pause collects that value and does not offer I've done this. The turn ends without further model calls. When they confirm, send the value, or deny or choose Other with a reason, the Goal resumes automatically with that answer. This request's pending watchers with resumeOn complete stay armed, so whichever answers first resumes the Goal; call this instead of yield_to_watch when you need both. Never ask the owner for an action in plain text. Use only in Goal mode, and only when you cannot proceed without them. Do not use this for a choice you can make, a timed question, or to wait only on CI or a background process.",
  inputSchema: {
    type: "object",
    properties: {
      statement: {
        type: "string",
        minLength: 1,
        maxLength: OWNER_PAUSE_STATEMENT_MAX,
        description:
          "Line 1: the action, one imperative sentence under 100 characters, such as \"Merge PR #42 in agentic-harness.\" Then the exact command, URL, or steps, including where to run a command. Put a command in a fenced code block. Do not tell the owner to copy it from a file, runbook, or earlier message. A file link may add context; it cannot be the only way to get the command. Do not recap progress, reasoning or what you tried, and do not restate the Goal.",
      },
      expects: {
        type: "string",
        enum: ["done", "text"],
        description:
          "done confirms the action is finished. text collects the value named by prompt. Omit for done.",
      },
      prompt: {
        type: "string",
        minLength: 1,
        maxLength: 120,
        description:
          "Required when expects is text. Short label for the field, such as \"Device code\".",
      },
    },
    required: ["statement"],
    additionalProperties: false,
  },
};

export const OWNER_PAUSE_STOP =
  "Stop task work. Harness is closing this turn and will pause the Goal until the owner answers. Do not keep working.";

// Harness writes this card itself when a waiting Goal's watcher results
// cannot wake it, so a Goal never waits on the owner without asking.
export const HOST_OWNER_PAUSE =
  "Let this Goal continue. Harness could not resume it automatically.";

export function hostOwnerPause(previous, line) {
  const lines = previous?.startsWith(HOST_OWNER_PAUSE)
    ? previous.split("\n").filter((item) => item.startsWith("- "))
    : [];
  const item = `- ${line.replace(/\s+/g, " ").trim()}`.slice(0, 600);
  if (!lines.includes(item)) lines.push(item);
  const head = [
    HOST_OWNER_PAUSE,
    "Choose I've done this to resume the Goal. It reviews these results first:",
    "",
  ];
  while (lines.length > 1 && [...head, ...lines].join("\n").length > OWNER_PAUSE_STATEMENT_MAX)
    lines.shift();
  return [...head, ...lines].join("\n");
}

// Harness writes this card when the progress check finds a Goal has stalled
// across its automatic continuations.
export const HOST_PROGRESS_PAUSE = "Goal paused: it stopped making progress.";

export function progressPause(explanation, { continuations, by, checkpoints = [] }) {
  const head = [
    HOST_PROGRESS_PAUSE,
    by
      ? `After ${continuations} automatic continuations, a progress check by ${by} found the Goal is not making progress:`
      : `After ${continuations} automatic continuations, Harness could not confirm the Goal is still making progress:`,
    "",
    explanation.trim(),
    "",
    "Choose I've done this to resume it as is, or Other to tell it what to do differently.",
  ];
  const recent = checkpoints
    .map((c) => `- ${c.replace(/\s+/g, " ").trim().slice(0, 300)}`)
    .filter((c) => c.length > 2);
  const lines = recent.length ? ["", "Recent checkpoints:", ...recent] : [];
  while (lines.length > 3 && [...head, ...lines].join("\n").length > OWNER_PAUSE_STATEMENT_MAX)
    lines.splice(2, 1);
  return [...head, ...lines].join("\n").slice(0, OWNER_PAUSE_STATEMENT_MAX);
}

export function checkOwnerPause(input) {
  const statement =
    typeof input?.statement === "string" ? input.statement.trim() : "";
  if (!statement || statement.length > OWNER_PAUSE_STATEMENT_MAX)
    throw new Error(
      `Describe the owner action in 1–${OWNER_PAUSE_STATEMENT_MAX} characters: one action line, then the exact command, URL, or steps.`,
    );
  const expects = input?.expects ?? "done";
  if (expects !== "done" && expects !== "text")
    throw new Error("Set expects to done or text.");
  const prompt = typeof input?.prompt === "string" ? input.prompt.trim() : "";
  if (input?.prompt !== undefined && typeof input.prompt !== "string")
    throw new Error("Name the value you need in 1–120 characters.");
  if (expects === "text") {
    if (!prompt || prompt.length > 120)
      throw new Error("Name the value you need in 1–120 characters.");
    return { statement, expects, prompt };
  }
  if (prompt)
    throw new Error("A done confirmation does not take a prompt.");
  return { statement, expects: "done" };
}

export function checkOwnerAnswer(choice, reason, expects = "done") {
  const text = typeof reason === "string" ? reason.trim() : "";
  const kind = expects === "text" ? "text" : "done";
  if (kind === "text" && choice === "done")
    throw new Error("Enter the requested value.");
  if (kind === "done" && choice === "text")
    throw new Error("Choose done, deny, or other.");
  if (!["done", "deny", "other", "text"].includes(choice))
    throw new Error(
      kind === "text"
        ? "Send the value, or choose deny or other."
        : "Choose done, deny, or other.",
    );
  if (choice === "text" && !text) throw new Error("Enter the requested value.");
  if ((choice === "deny" || choice === "other") && !text)
    throw new Error("Deny and Other need a reason.");
  if (text.length > 4000)
    throw new Error("Keep the reason under 4,000 characters.");
  return { choice, reason: text };
}

export function ownerAnswerDisplay(answer) {
  if (answer.choice === "done")
    return "Done. The owner confirmed this is complete.";
  if (answer.choice === "deny") return `Denied: ${answer.reason}`;
  return answer.reason;
}

export function ownerAnswerPrompt(statement, answer) {
  const line =
    answer.choice === "done"
      ? "Done. The owner confirmed this is complete."
      : answer.choice === "deny"
        ? `Denied.\n${answer.reason}`
        : answer.choice === "text"
          ? `The owner provided:\n${answer.reason}`
          : answer.choice === "other"
            ? `Other.\n${answer.reason}`
            : `The owner wrote:\n${answer.reason}`;
  return [
    "The owner answered the pause that was blocking this Goal. Continue the objective from saved progress and do not repeat completed work.",
    statement.startsWith(HOST_OWNER_PAUSE)
      ? "Harness asked the owner to let the Goal continue after watcher results could not resume it. Review these results with list_watches before continuing:"
      : statement.startsWith(HOST_PROGRESS_PAUSE)
        ? "Harness paused this Goal because a progress check found it was not making progress. Address the explanation below before continuing, and do not repeat the stalled approach:"
        : "You asked the owner to:",
    statement,
    "Answer:",
    line,
    answer.choice === "deny" && DENIAL_RECOVERY,
  ].filter(Boolean).join("\n\n");
}
