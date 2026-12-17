'use strict';

// I keep every AI queue's retry schedule in ONE table, so a failed job can wait for its next attempt without
// blocking the worker and without adding a column to seven different job tables. A row exists only once a job
// has failed at least once. next_attempt_at_ms = 0 means "eligible now".
const ScheduleTableName = 'ai_job_schedule';
const MaximumHistoryEntries = 10;
const HistoryRetentionDays = 30;

// SQLite has no millisecond clock function, so I derive epoch milliseconds from julianday('now').
const SqlNowMs = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";

// I create the schedule table. Every store that filters its claim query by it calls this first, so a store
// built on its own (for example in a test) never prepares a statement against a missing table.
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

// I return a SQL condition that is true when a job is NOT waiting for a scheduled retry. A job with no schedule
// row, or whose retry time has passed, is eligible. queueName is a code constant, never user input.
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
  // I drop old, already-eligible rows so the table cannot grow for ever.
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

  // I append one failure to a job's bounded error history and set when it may run again (0 = never deferred).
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
    // I schedule a retry. The job stays QUEUED in its own table but is skipped until nextAttemptAtMs.
    Defer({ queueName, jobId, nextAttemptAtMs, attempt, errorCode, message, status }) {
      Write(queueName, jobId, nextAttemptAtMs, MakeEntry({ attempt, errorCode, message, status }));
    },
    // I record a final failure in the history without deferring the job (HR can retry it at once).
    RecordFailure({ queueName, jobId, attempt, errorCode, message, status }) {
      Write(queueName, jobId, 0, MakeEntry({ attempt, errorCode, message, status }));
    },
    // I make a claimed job eligible-by-default again. Its error history stays for diagnostics.
    MarkClaimed(queueName, jobId) { statements.claimed.run(queueName, jobId); },
    GetHistory(queueName, jobId) { return ReadHistory(statements.find.get(queueName, jobId)); },
    // I return the soonest future retry time, or null when nothing is waiting.
    GetEarliestDeferralMs() {
      const row = statements.earliest.get();
      return row && row.nextMs !== null && row.nextMs !== undefined ? Number(row.nextMs) : null;
    },
    CountDeferred() { return Number(statements.countDeferred.get().total); },
    ListDeferred(limit = 50) { return statements.listDeferred.all(Math.max(1, Math.min(200, limit))).map((row) => Object.assign({}, row)); },
  };
}

module.exports = { EnsureJobScheduleTable, NotDeferredCondition, CreateJobScheduleStore, ScheduleTableName };
