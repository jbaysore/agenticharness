// A narrow index of the few events chat views look up: work items other than
// streamed output, ready context readings and each reply's first text. It lets
// reliability and step reads skip payloads they would otherwise scan, which on
// a large archive means seconds of blocking disk reads.
//
// A trigger fills it for every new event, whichever host version writes it.
// History from before the index existed is covered chat by chat, newest first:
// a chat's events with id >= its covered-from id are indexed, and readers fall
// back to scanning only the older rest.

export const OUTPUT_KINDS = ["command-output", "token-usage"];

export function setupEventKinds(db) {
  const existed = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='event_kinds_meta'",
    )
    .get();
  db.exec(`
    CREATE TABLE IF NOT EXISTS event_kinds(event_id INTEGER PRIMARY KEY, conversation_id TEXT, run_id TEXT, type TEXT NOT NULL, kind TEXT, ref TEXT);
    CREATE INDEX IF NOT EXISTS event_kinds_conversation ON event_kinds(conversation_id,type,kind,event_id);
    CREATE INDEX IF NOT EXISTS event_kinds_run ON event_kinds(run_id,type,event_id);
    CREATE UNIQUE INDEX IF NOT EXISTS event_kinds_first_text ON event_kinds(conversation_id,ref) WHERE type='text';
    CREATE TABLE IF NOT EXISTS event_kinds_coverage(conversation_id TEXT PRIMARY KEY, below_id INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS event_kinds_meta(cutover INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS event_kinds_insert AFTER INSERT ON events
    WHEN NEW.type IN ('work','context-usage','text') BEGIN
      INSERT INTO event_kinds(event_id,conversation_id,run_id,type,kind)
        SELECT NEW.id, NEW.conversation_id, NEW.run_id, 'work', json_extract(NEW.payload,'$.kind')
        WHERE NEW.type='work' AND json_extract(NEW.payload,'$.kind') NOT IN ('command-output','token-usage');
      INSERT INTO event_kinds(event_id,conversation_id,run_id,type,kind)
        SELECT NEW.id, NEW.conversation_id, NEW.run_id, 'context-usage', 'ready'
        WHERE NEW.type='context-usage' AND json_extract(NEW.payload,'$.state')='ready';
      INSERT OR IGNORE INTO event_kinds(event_id,conversation_id,run_id,type,ref)
        SELECT NEW.id, NEW.conversation_id, NEW.run_id, 'text', json_extract(NEW.payload,'$.messageId')
        WHERE NEW.type='text' AND json_extract(NEW.payload,'$.messageId') IS NOT NULL;
    END;
  `);
  // Everything written from here on is indexed by the trigger.
  if (!existed)
    db.prepare("INSERT INTO event_kinds_meta(cutover) VALUES(?)").run(
      db.prepare("SELECT COALESCE(MAX(id),0) AS id FROM events").get().id,
    );
  return db.prepare("SELECT cutover FROM event_kinds_meta").get().cutover;
}

// The lowest event id from which a chat's events are all indexed.
export function coveredFrom(db, cutover, conversationId) {
  return (
    db
      .prepare(
        "SELECT below_id FROM event_kinds_coverage WHERE conversation_id=?",
      )
      .get(conversationId)?.below_id ?? cutover + 1
  );
}

// The next chat with unindexed history, most recently active first.
export function nextUncovered(db, cutover) {
  if (!cutover) return null;
  return (
    db
      .prepare(
        `SELECT c.id FROM conversations c LEFT JOIN event_kinds_coverage k ON k.conversation_id=c.id
          WHERE COALESCE(k.below_id, ?) > 0 ORDER BY c.updated_at DESC LIMIT 1`,
      )
      .get(cutover + 1)?.id ?? null
  );
}

// Indexes one batch of a chat's older history, newest first. The read happens
// outside the write transaction so the write lock is only held for the small
// inserts. Returns false once the chat is fully covered.
export function backfillBatch(db, cutover, conversationId, size = 500) {
  const below = coveredFrom(db, cutover, conversationId);
  if (below <= 0) return false;
  const floor =
    db
      .prepare(
        "SELECT id FROM events WHERE conversation_id=? AND id<? ORDER BY id DESC LIMIT 1 OFFSET ?",
      )
      .get(conversationId, below, size - 1)?.id ?? 0;
  const rows = db
    .prepare(
      `SELECT id, run_id, type,
         CASE type WHEN 'work' THEN json_extract(payload,'$.kind')
           WHEN 'context-usage' THEN json_extract(payload,'$.state')
           ELSE json_extract(payload,'$.messageId') END AS value
       FROM events WHERE conversation_id=? AND id>=? AND id<?
         AND type IN ('work','context-usage','text')`,
    )
    .all(conversationId, floor, below);
  const work = db.prepare(
    "INSERT OR IGNORE INTO event_kinds(event_id,conversation_id,run_id,type,kind) VALUES(?,?,?,?,?)",
  );
  // Walking backwards, an earlier text event for the same reply replaces the
  // one recorded so far.
  const text = db.prepare(
    `INSERT INTO event_kinds(event_id,conversation_id,run_id,type,ref) VALUES(?,?,?,'text',?)
      ON CONFLICT(conversation_id,ref) WHERE type='text'
      DO UPDATE SET event_id=excluded.event_id, run_id=excluded.run_id
      WHERE excluded.event_id < event_kinds.event_id`,
  );
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of rows) {
      if (row.type === "work" && row.value != null && !OUTPUT_KINDS.includes(row.value))
        work.run(row.id, conversationId, row.run_id, "work", row.value);
      else if (row.type === "context-usage" && row.value === "ready")
        work.run(row.id, conversationId, row.run_id, "context-usage", "ready");
      else if (row.type === "text" && row.value != null)
        text.run(row.id, conversationId, row.run_id, row.value);
    }
    db.prepare(
      "INSERT INTO event_kinds_coverage(conversation_id,below_id) VALUES(?,?) ON CONFLICT(conversation_id) DO UPDATE SET below_id=excluded.below_id",
    ).run(conversationId, floor);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return floor > 0;
}
