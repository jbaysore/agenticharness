export const DENIAL_REASON_MAX = 4000;

export const DENIAL_RECOVERY =
  "Respect the denial. Do not retry the same action, ask for it again, or route around the restriction. Use the user's feedback and continue any authorized work. Present viable alternatives when the user needs to choose. If a missing constraint changes which alternatives are acceptable, ask one focused question through the question card. If no path remains, explain the blocker. Honor any request to stop.";

export function denialMessage(answer, action) {
  return [
    `The user declined ${action}.`,
    answer.reason && `User feedback:\n${answer.reason}`,
    DENIAL_RECOVERY,
  ].filter(Boolean).join("\n\n");
}

export function nativeDenialFeedback(denials) {
  return [
    "Harness recorded these user decisions for the current task:",
    ...denials.map(({ title, reason }) => [
      `Declined action: ${title}`,
      reason && `User feedback:\n${reason}`,
    ].filter(Boolean).join("\n")),
    DENIAL_RECOVERY,
  ].join("\n\n");
}
