// Each restart step reports how complete it is from milestones the host or
// this browser actually observed. Nothing advances on a timer.
export const RESTART_STEPS = ["backup", "restart", "reload"];

const clamp = (value) =>
  Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

// While the host is down nothing can stream, so the restart step follows what
// /health shows: the old host stopping, a new one answering, it becoming ready.
// usable is reported separately and moves the dialog to the reload step.
export function restartPercent(health, { instanceId, sawDown } = {}) {
  if (!health?.reachable) return 30;
  const fresh = sawDown || (instanceId && health.instanceId !== instanceId);
  if (!fresh) return 0;
  if (health.ready === false) return 60;
  return 85;
}

export function reloadPercent(done, total) {
  if (!total) return 0;
  return clamp((100 * done) / total);
}

// Earlier steps read 100%, later ones 0%. The active step never goes back.
export function stepPercents(phase, saved = {}) {
  const active = RESTART_STEPS.indexOf(phase);
  return Object.fromEntries(
    RESTART_STEPS.map((id, index) => [
      id,
      index < active ? 100 : index > active ? 0 : clamp(saved[id]),
    ]),
  );
}

// Merges a new reading into the saved per-step values without lowering them.
export function raisePercent(saved = {}, step, value) {
  const next = clamp(value);
  return next > clamp(saved[step]) ? { ...saved, [step]: next } : saved;
}
