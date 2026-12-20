'use strict';

const ScheduleTableName = 'ai_job_schedule';
const MaximumHistoryEntries = 10;
const HistoryRetentionDays = 30;

const SqlNowMs = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";

function EnsureJobScheduleTable(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS ' + ScheduleTableName + ' (' +
    ' queue_name TEXT NOT NULL,' +
    ' job_id INTEGER NOT NULL,' +
    ' next_attempt_at_ms INTEGER NOT NULL DEFAULT 0,' +
    ' last_error_code TEXT,' +
    ' last_error_message TEXT,' +
    " error_history_json TEXT NOT NULL DEFAULT '[]'," +
    " updated_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    ' PRIMARY KEY (queue_name, job_id)' +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_ai_job_schedule_next ON ' + ScheduleTableName + '(next_attempt_at_ms);'
  );
}

function NotDeferredCondition(queueName, jobIdExpression) {
  if (!/^[A-Z_]+$/.test(queueName)) throw new Error('Invalid queue name.');
  return 'NOT EXISTS (SELECT 1 FROM ' + ScheduleTableName + ' s WHERE s.queue_name = \'' + queueName + '\' AND s.job_id = ' +
    jobIdExpression + ' AND s.next_attempt_at_ms > ' + SqlNowMs + ')';
}

function ReadHistory(row) {
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.historyJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function CreateJobScheduleStore(db) {
  EnsureJobScheduleTable(db);
  db.exec("DELETE FROM " + ScheduleTableName + " WHERE next_attempt_at_ms = 0 AND updated_at < datetime('now', '-" + HistoryRetentionDays + " days')");

  const statements = {
    find: db.prepare('SELECT error_history_json AS historyJson FROM ' + ScheduleTableName + ' WHERE queue_name = ? AND job_id = ?'),
    upsert: db.prepare(
      'INSERT INTO ' + ScheduleTableName + ' (queue_name, job_id, next_attempt_at_ms, last_error_code, last_error_message, error_history_json, updated_at)' +
      " VALUES (?, ?, ?, ?, ?, ?, datetime('now'))" +
      ' ON CONFLICT(queue_name, job_id) DO UPDATE SET next_attempt_at_ms = excluded.next_attempt_at_ms,' +
      ' last_error_code = excluded.last_error_code, last_error_message = excluded.last_error_message,' +
      " error_history_json = excluded.error_history_json, updated_at = datetime('now')"
    ),
    claimed: db.prepare('UPDATE ' + ScheduleTableName + " SET next_attempt_at_ms = 0, updated_at = datetime('now') WHERE queue_name = ? AND job_id = ?"),
    earliest: db.prepare('SELECT MIN(next_attempt_at_ms) AS nextMs FROM ' + ScheduleTableName + ' WHERE next_attempt_at_ms > ' + SqlNowMs),
    listDeferred: db.prepare(
      'SELECT queue_name AS queueName, job_id AS jobId, next_attempt_at_ms AS nextAttemptAtMs, last_error_code AS lastErrorCode FROM ' +
      ScheduleTableName + ' WHERE next_attempt_at_ms > ' + SqlNowMs + ' ORDER BY next_attempt_at_ms LIMIT ?'
    ),
    countDeferred: db.prepare('SELECT COUNT(*) AS total FROM ' + ScheduleTableName + ' WHERE next_attempt_at_ms > ' + SqlNowMs),
  };

  function Write(queueName, jobId, nextAttemptAtMs, entry) {
    const history = ReadHistory(statements.find.get(queueName, jobId));
    history.push(entry);
    const trimmed = history.slice(-MaximumHistoryEntries);
    statements.upsert.run(queueName, jobId, Math.max(0, Math.round(nextAttemptAtMs)), entry.code, entry.message, JSON.stringify(trimmed));
  }

  function MakeEntry({ attempt, errorCode, message, status }) {
    return {
      at: new Date().toISOString(),
      attempt: Number(attempt) || 0,
      code: String(errorCode || 'UNKNOWN').slice(0, 60),
      status: Number.isInteger(status) ? status : null,
      message: String(message || '').replace(/[\r\n\t]+/g, ' ').slice(0, 200),
    };
  }

  return {
    Defer({ queueName, jobId, nextAttemptAtMs, attempt, errorCode, message, status }) {
      Write(queueName, jobId, nextAttemptAtMs, MakeEntry({ attempt, errorCode, message, status }));
    },
    RecordFailure({ queueName, jobId, attempt, errorCode, message, status }) {
      Write(queueName, jobId, 0, MakeEntry({ attempt, errorCode, message, status }));
    },
    MarkClaimed(queueName, jobId) { statements.claimed.run(queueName, jobId); },
    GetHistory(queueName, jobId) { return ReadHistory(statements.find.get(queueName, jobId)); },
    GetEarliestDeferralMs() {
      const row = statements.earliest.get();
      return row && row.nextMs !== null && row.nextMs !== undefined ? Number(row.nextMs) : null;
    },
    CountDeferred() { return Number(statements.countDeferred.get().total); },
    ListDeferred(limit = 50) { return statements.listDeferred.all(Math.max(1, Math.min(200, limit))).map((row) => Object.assign({}, row)); },
  };
}

module.exports = { EnsureJobScheduleTable, NotDeferredCondition, CreateJobScheduleStore, ScheduleTableName };
