import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, relative } from 'node:path';

const APPLICATION_ID = 0x48535746;
const SCHEMA_VERSION = 1;

function checkedDatabase(path) {
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (relative(parent, realpathSync(parent)))
    throw new Error('Local workflow store directory is not isolated');
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const stat = lstatSync(`${path}${suffix}`, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1))
      throw new Error('Local workflow store requires isolated regular files');
  }
  return path;
}

function initializeDatabase(db) {
  db.exec('PRAGMA busy_timeout = 2000; BEGIN IMMEDIATE');
  const { application_id: identity } = db
    .prepare('PRAGMA application_id')
    .get();
  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  const schema = db
    .prepare("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'")
    .all();
  if (identity === 0 && version === 0 && !schema.length) {
    db.exec(`
      PRAGMA application_id = ${APPLICATION_ID};
      PRAGMA user_version = ${SCHEMA_VERSION};
      CREATE TABLE workflow_log (
        sequence INTEGER PRIMARY KEY,
        event_key TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('decision', 'note')),
        item_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision > 0),
        status TEXT,
        body TEXT NOT NULL,
        author_id TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        UNIQUE (event_key, kind, item_id, revision),
        CHECK (
          (kind = 'decision' AND item_id = '' AND status IS NOT NULL) OR
          (kind = 'note' AND item_id <> '' AND status IS NULL)
        )
      ) STRICT;
      CREATE TRIGGER workflow_log_no_update
      BEFORE UPDATE ON workflow_log BEGIN
        SELECT RAISE(ABORT, 'Workflow history is append only');
      END;
      CREATE TRIGGER workflow_log_no_delete
      BEFORE DELETE ON workflow_log BEGIN
        SELECT RAISE(ABORT, 'Workflow history is append only');
      END;
    `);
  } else if (
    identity !== APPLICATION_ID ||
    version !== SCHEMA_VERSION ||
    !['workflow_log', 'workflow_log_no_update', 'workflow_log_no_delete'].every(
      (name) => schema.some((entry) => entry.name === name),
    )
  ) {
    throw new Error(
      'Local workflow database identity or schema does not match',
    );
  }
  db.exec('COMMIT');
}

// Versions are the only stored records. The latest revision supplies current
// state, and a transaction checks its revision before appending the next one.
export function openLocalWorkflowStore(path, authors) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(checkedDatabase(path));
  try {
    initializeDatabase(db);
  } catch (error) {
    db.close();
    throw error;
  }

  const latestItem = db.prepare(`
    SELECT * FROM workflow_log
    WHERE event_key = ? AND kind = ? AND item_id = ?
    ORDER BY revision DESC LIMIT 1
  `);
  const currentDecisions = db.prepare(`
    SELECT * FROM workflow_log WHERE sequence IN (
      SELECT MAX(sequence) FROM workflow_log
      WHERE kind = 'decision' GROUP BY event_key
    )
  `);
  const eventHistory = db.prepare(`
    SELECT * FROM workflow_log WHERE event_key = ? ORDER BY sequence
  `);
  const addRevision = db.prepare(`
    INSERT INTO workflow_log (event_key, kind, item_id, revision, status, body,
                              author_id, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  function view(row) {
    const { label } = authors.get(row.author_id);
    const version = {
      revision: row.revision,
      author: { id: row.author_id, label },
      recordedAt: row.recorded_at,
    };
    return row.kind === 'note'
      ? { id: row.item_id, text: row.body, ...version }
      : { status: row.status, rationale: row.body, ...version };
  }

  function readEvent(key) {
    let decision = null;
    const notes = new Map();
    const history = [];
    for (const row of eventHistory.all(key)) {
      const version = view(row);
      if (row.kind === 'note') notes.set(row.item_id, version);
      else decision = version;
      history.push({ kind: row.kind, ...version });
    }
    return { decision, notes: [...notes.values()], history };
  }

  function write({
    eventKey,
    kind,
    itemId,
    revision,
    status = null,
    body,
    author,
  }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (itemId !== null) {
        const current = latestItem.get(eventKey, kind, itemId);
        if (kind === 'note' && !current) return 404;
        if (kind === 'note' && current.author_id !== author) return 403;
        if (revision !== (current?.revision ?? 0)) return 409;
      }
      addRevision.run(
        eventKey,
        kind,
        itemId ?? randomUUID(),
        revision + 1,
        status,
        body,
        author,
        new Date().toISOString(),
      );
      db.exec('COMMIT');
      return 200;
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  }

  return {
    decisions: () =>
      new Map(currentDecisions.all().map((row) => [row.event_key, view(row)])),
    decision(key) {
      const row = latestItem.get(key, 'decision', '');
      return row ? view(row) : null;
    },
    readEvent,
    write,
    close: () => db.close(),
  };
}
