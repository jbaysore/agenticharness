export const liveWatch = (watch) =>
  ["registering", "pending", "settling", "retrying"].includes(watch.status);

// A finished watch card sits where the chat was when it was registered: just
// after the last message written by then, so later replies and turns scroll
// past it like any other message. A watch still in progress, or one with no
// earlier message, stays at the end (key null), so later work cannot bury what
// the chat is waiting on.
export function placeWatches(messages = [], watches = []) {
  const times = messages.map((m) => ({ id: m.id, at: Date.parse(m.created_at) }));
  const placed = new Map();
  for (const watch of watches) {
    let key = null;
    if (!liveWatch(watch) && Number.isFinite(watch.createdAt))
      for (const m of times) if (m.at <= watch.createdAt) key = m.id;
    placed.set(key, [...(placed.get(key) ?? []), watch]);
  }
  return placed;
}
