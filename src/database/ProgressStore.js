'use strict';

// I keep tracked AI operations and their history. Rows hold identifiers, codes and timings only: never CV text,
// names, prompts, keys or raw error messages.
const { ToSqlList } = require('./SchemaHelpers');
const { RunInTransaction } = require('./Transactions');
const { ProgressStatuses, FinishedStatuses, FinishedRetentionDays } = require('../config/ProgressRules');

const Columns = 'id, operation_type AS operationType, subject_type AS subjectType, subject_id AS subjectId, owner_id AS ownerId,' +
  ' status, stage_index AS stageIndex, completed_units AS completedUnits, total_units AS totalUnits, attempts,' +
  ' next_retry_at_ms AS nextRetryAtMs, error_code AS errorCode, created_at_ms AS createdAtMs, started_at_ms AS startedAtMs,' +
  ' finished_at_ms AS finishedAtMs, heartbeat_at_ms AS heartbeatAtMs, updated_at_ms AS updatedAtMs';

// The fields a caller may change, mapped to their columns. Nothing outside this list reaches the SQL text.
const Writable = Object.freeze({
  status: 'status', stageIndex: 'stage_index', completedUnits: 'completed_units', totalUnits: 'total_units', attempts: 'attempts',
  nextRetryAtMs: 'next_retry_at_ms', errorCode: 'error_code', startedAtMs: 'started_at_ms', finishedAtMs: 'finished_at_ms',
  heartbeatAtMs: 'heartbeat_at_ms', updatedAtMs: 'updated_at_ms',
});

function CreateProgressStore(db) {
  const finished = ToSqlList(FinishedStatuses);
  db.exec(
    'CREATE TABLE IF NOT EXISTS ai_operations (' +
    ' id TEXT PRIMARY KEY,' +
    ' operation_type TEXT NOT NULL,' +
    ' subject_type TEXT NOT NULL,' +
    ' subject_id INTEGER NOT NULL,' +
    ' owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,' +
    ' status TEXT NOT NULL CHECK (status IN (' + ToSqlList(Object.values(ProgressStatuses)) + ')),' +
    ' stage_index INTEGER NOT NULL DEFAULT 0,' +
    ' completed_units INTEGER, total_units INTEGER,' +
    ' attempts INTEGER NOT NULL DEFAULT 0,' +
    ' next_retry_at_ms INTEGER, error_code TEXT,' +
    ' created_at_ms INTEGER NOT NULL, started_at_ms INTEGER, finished_at_ms INTEGER, heartbeat_at_ms INTEGER,' +
    ' updated_at_ms INTEGER NOT NULL' +
    ');' +
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_operations_one_active ON ai_operations(operation_type, subject_type, subject_id)' +
    ' WHERE status NOT IN (' + finished + ');' +
    'CREATE INDEX IF NOT EXISTS idx_ai_operations_owner ON ai_operations(owner_id, updated_at_ms DESC);' +
    'CREATE INDEX IF NOT EXISTS idx_ai_operations_type ON ai_operations(operation_type, updated_at_ms DESC);' +
    'CREATE TABLE IF NOT EXISTS ai_operation_events (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' operation_id TEXT NOT NULL REFERENCES ai_operations(id) ON DELETE CASCADE,' +
    ' at_ms INTEGER NOT NULL, event TEXT NOT NULL, status TEXT NOT NULL, stage_key TEXT, attempt INTEGER NOT NULL, error_code TEXT' +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_ai_operation_events ON ai_operation_events(operation_id, id);'
  );

  const statements = {
    insert: db.prepare('INSERT INTO ai_operations (id, operation_type, subject_type, subject_id, owner_id, status, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    find: db.prepare('SELECT ' + Columns + ' FROM ai_operations WHERE id = ?'),
    findActive: db.prepare('SELECT ' + Columns + ' FROM ai_operations WHERE operation_type = ? AND subject_type = ? AND subject_id = ? AND status NOT IN (' + finished + ')'),
    listOwn: db.prepare('SELECT ' + Columns + " FROM ai_operations WHERE owner_id = ? AND operation_type <> 'CV_ASSESSMENT' ORDER BY updated_at_ms DESC, rowid DESC LIMIT ?"),
    listCv: db.prepare('SELECT ' + Columns + " FROM ai_operations WHERE operation_type = 'CV_ASSESSMENT' ORDER BY updated_at_ms DESC, rowid DESC LIMIT ?"),
    listRunning: db.prepare('SELECT ' + Columns + " FROM ai_operations WHERE status = 'RUNNING'"),
    beat: db.prepare("UPDATE ai_operations SET heartbeat_at_ms = ? WHERE id = ? AND status = 'RUNNING'"),
    addEvent: db.prepare('INSERT INTO ai_operation_events (operation_id, at_ms, event, status, stage_key, attempt, error_code) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    events: db.prepare('SELECT at_ms AS atMs, event, status, stage_key AS stageKey, attempt, error_code AS errorCode FROM ai_operation_events WHERE operation_id = ? ORDER BY id DESC LIMIT ?'),
    prune: db.prepare('DELETE FROM ai_operations WHERE status IN (' + finished + ') AND finished_at_ms < ?'),
  };
  statements.prune.run(Date.now() - FinishedRetentionDays * 86400000);

  const Plain = (row) => (row ? Object.assign({}, row) : null);

  return {
    Insert({ id, operationType, subjectType, subjectId, ownerId, nowMs }) {
      statements.insert.run(id, operationType, subjectType, subjectId, ownerId, ProgressStatuses.QUEUED, nowMs, nowMs);
    },
    Find(id) { return Plain(statements.find.get(id)); },
    FindActive(operationType, subjectType, subjectId) { return Plain(statements.findActive.get(operationType, subjectType, subjectId)); },
    ListOwn(ownerId, limit) { return statements.listOwn.all(ownerId, limit).map(Plain); },
    ListCv(limit) { return statements.listCv.all(limit).map(Plain); },
    ListByTypes(types, limit) {
      if (!Array.isArray(types) || types.length === 0) return [];
      const query = 'SELECT ' + Columns + ' FROM ai_operations WHERE operation_type IN (' + ToSqlList(types) + ') ORDER BY updated_at_ms DESC, rowid DESC LIMIT ?';
      return db.prepare(query).all(limit).map(Plain);
    },
    ListRunning() { return statements.listRunning.all().map(Plain); },
    ListUnfinished() {
      return db.prepare('SELECT ' + Columns + ' FROM ai_operations WHERE status NOT IN (' + finished + ') ORDER BY updated_at_ms, rowid').all().map(Plain);
    },
    // The row and its history entry are saved together.
    Change(id, changes, event) {
      const keys = Object.keys(changes);
      if (keys.some((key) => !Writable[key])) throw new Error('Unknown progress field.');
      RunInTransaction(db, () => {
        db.prepare('UPDATE ai_operations SET ' + keys.map((key) => Writable[key] + ' = ?').join(', ') + ' WHERE id = ?').run(...keys.map((key) => changes[key]), id);
        if (event) statements.addEvent.run(id, event.atMs, event.event, event.status, event.stageKey, event.attempt, event.errorCode);
        return { ok: true };
      });
    },
    Beat(ids, nowMs) {
      if (!ids.length) return;
      RunInTransaction(db, () => { ids.forEach((id) => statements.beat.run(nowMs, id)); return { ok: true }; });
    },
    ListEvents(id, limit = 100) { return statements.events.all(id, limit).map(Plain).reverse(); },
  };
}

module.exports = { CreateProgressStore };
