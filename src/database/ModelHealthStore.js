'use strict';

// I persist how each Gemini model has been behaving, so a cooldown or a "model does not exist" finding survives
// a restart instead of being rediscovered by spending requests. Only counters and timestamps are stored: never
// prompts, CV text or API keys.
function CreateModelHealthStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS ai_model_health (' +
    ' model TEXT PRIMARY KEY,' +
    ' cooldown_until_ms INTEGER NOT NULL DEFAULT 0,' +
    ' cooldown_status INTEGER,' +
    ' cooldown_kind TEXT,' +
    ' disabled_until_ms INTEGER NOT NULL DEFAULT 0,' +
    ' consecutive_failures INTEGER NOT NULL DEFAULT 0,' +
    ' success_count INTEGER NOT NULL DEFAULT 0,' +
    ' failure_count INTEGER NOT NULL DEFAULT 0,' +
    ' timeout_count INTEGER NOT NULL DEFAULT 0,' +
    ' rate_limit_count INTEGER NOT NULL DEFAULT 0,' +
    ' invalid_response_count INTEGER NOT NULL DEFAULT 0,' +
    ' total_latency_ms INTEGER NOT NULL DEFAULT 0,' +
    ' last_success_at TEXT,' +
    ' last_failure_at TEXT,' +
    ' last_error_code TEXT' +
    ');'
  );

  const statements = {
    all: db.prepare('SELECT * FROM ai_model_health'),
    upsert: db.prepare(
      'INSERT INTO ai_model_health (model, cooldown_until_ms, cooldown_status, cooldown_kind, disabled_until_ms, consecutive_failures,' +
      ' success_count, failure_count, timeout_count, rate_limit_count, invalid_response_count, total_latency_ms, last_success_at, last_failure_at, last_error_code)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)' +
      ' ON CONFLICT(model) DO UPDATE SET cooldown_until_ms = excluded.cooldown_until_ms, cooldown_status = excluded.cooldown_status,' +
      ' cooldown_kind = excluded.cooldown_kind, disabled_until_ms = excluded.disabled_until_ms, consecutive_failures = excluded.consecutive_failures,' +
      ' success_count = excluded.success_count, failure_count = excluded.failure_count, timeout_count = excluded.timeout_count,' +
      ' rate_limit_count = excluded.rate_limit_count, invalid_response_count = excluded.invalid_response_count, total_latency_ms = excluded.total_latency_ms,' +
      ' last_success_at = excluded.last_success_at, last_failure_at = excluded.last_failure_at, last_error_code = excluded.last_error_code'
    ),
  };

  return {
    LoadAll() {
      return statements.all.all().map((row) => ({
        model: row.model,
        cooldownUntilMs: Number(row.cooldown_until_ms),
        cooldownStatus: row.cooldown_status === null ? null : Number(row.cooldown_status),
        cooldownKind: row.cooldown_kind || null,
        disabledUntilMs: Number(row.disabled_until_ms),
        consecutiveFailures: Number(row.consecutive_failures),
        successCount: Number(row.success_count),
        failureCount: Number(row.failure_count),
        timeoutCount: Number(row.timeout_count),
        rateLimitCount: Number(row.rate_limit_count),
        invalidResponseCount: Number(row.invalid_response_count),
        totalLatencyMs: Number(row.total_latency_ms),
        lastSuccessAt: row.last_success_at || null,
        lastFailureAt: row.last_failure_at || null,
        lastErrorCode: row.last_error_code || null,
      }));
    },
    Save(record) {
      statements.upsert.run(
        record.model, Math.round(record.cooldownUntilMs), record.cooldownStatus, record.cooldownKind, Math.round(record.disabledUntilMs),
        record.consecutiveFailures, record.successCount, record.failureCount, record.timeoutCount, record.rateLimitCount,
        record.invalidResponseCount, Math.round(record.totalLatencyMs), record.lastSuccessAt, record.lastFailureAt, record.lastErrorCode
      );
    },
  };
}

module.exports = { CreateModelHealthStore };
