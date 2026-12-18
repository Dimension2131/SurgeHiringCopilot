'use strict';

const { ErrorCategories, IsModelSpecificFailure } = require('./GeminiErrorClassifier');

// The ONE place that says which configured model each kind of task prefers. A model ID is only ever used if it is
// also listed in GEMINI_MODELS, so .env stays the source of truth for what exists; this table only sets the order.
// Quality-sensitive tasks (assessment, interview material) keep the most capable model first; short, low-risk
// drafting tasks start with the fast model. The weakest model is always last, never preferred for assessment.
const TaskModelPreferences = Object.freeze({
  // Short, bounded generation jobs use the higher-throughput model first. This conserves the smaller
  // daily allowances for CV assessments while keeping a stronger model available as fallback.
  SKILLS: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
  ASSESSMENT: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'],
  ADVERT: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
  OUTCOME: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
  RUBRIC: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
  QUESTION_PACK: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
  SUMMARY: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
});

// Minimum gap between two requests to the same model. Google no longer publishes free-tier limits in its docs
// (they are shown only in AI Studio), so these conservative gaps come from the project's own AI Studio readings
// and can be overridden with the client's pacing option.
const DefaultPacingMs = Object.freeze({ 'gemini-3.5-flash-lite': 5000, default: 15000 });
const ModelUnavailableDisableMs = 24 * 60 * 60 * 1000;
const MinimumCooldownMs = 1000;
const FailureCooldownBaseMs = 30000;
const FailureCooldownMaxMs = 10 * 60 * 1000;

function NewRecord(model) {
  return {
    model, cooldownUntilMs: 0, cooldownStatus: null, cooldownKind: null, disabledUntilMs: 0, consecutiveFailures: 0,
    successCount: 0, failureCount: 0, timeoutCount: 0, rateLimitCount: 0, invalidResponseCount: 0, totalLatencyMs: 0,
    lastSuccessAt: null, lastFailureAt: null, lastErrorCode: null,
  };
}

// I track how every configured model is behaving, keep cooldowns, and order candidates for a task. State is
// written through to ai_model_health when a store is supplied, so a restart does not forget a cooldown.
function CreateModelSelector({ models, healthStore, now, random, dailyResetDelayMs, taskModelPreferences, defaultPacingMs }) {
  const clock = typeof now === 'function' ? now : Date.now;
  const roll = typeof random === 'function' ? random : Math.random;
  const configuredModels = [...new Set(Array.isArray(models) ? models : [])];
  const preferences = taskModelPreferences || TaskModelPreferences;
  const pacingDefaults = defaultPacingMs || DefaultPacingMs;
  const records = new Map();
  for (const model of configuredModels) records.set(model, NewRecord(model));
  if (healthStore) {
    for (const saved of healthStore.LoadAll()) if (records.has(saved.model)) records.set(saved.model, Object.assign(NewRecord(saved.model), saved));
  }

  function Persist(record) {
    if (!healthStore) return;
    try { healthStore.Save(record); } catch (error) { /* Health tracking must never break an assessment. */ }
  }

  function ActiveUntilMs(record) { return Math.max(record.cooldownUntilMs, record.disabledUntilMs); }

  function GetPacingMs(model, overrides) {
    if (overrides && Number.isFinite(overrides[model])) return overrides[model];
    return pacingDefaults[model] !== undefined ? pacingDefaults[model] : pacingDefaults.default;
  }

  // I return the models to try for a task, best first, skipping any in cooldown or disabled. When none can be
  // used I throw an error that says how long to wait (or that configuration is wrong), so the job is scheduled
  // instead of every model being hammered.
  function OrderModels(taskName) {
    const at = clock();
    const preferred = preferences[taskName] || [];
    const ordered = [...new Set([...preferred, ...configuredModels])].filter((model) => records.has(model));
    const usable = ordered.filter((model) => ActiveUntilMs(records.get(model)) <= at);
    if (usable.length) return usable;

    const waiting = ordered.map((model) => records.get(model)).sort((left, right) => ActiveUntilMs(left) - ActiveUntilMs(right));
    const soonest = waiting[0];
    if (!soonest) {
      const empty = new Error('No Gemini models are configured. Set GEMINI_MODELS in .env.');
      empty.errorCategory = ErrorCategories.MODEL_UNAVAILABLE;
      empty.retryable = false;
      throw empty;
    }
    // Every model is out. If all are disabled as nonexistent/not permitted, waiting will not fix configuration.
    if (waiting.every((record) => record.disabledUntilMs > at && record.disabledUntilMs >= record.cooldownUntilMs)) {
      const permanent = new Error('None of the configured Gemini models can be used (not found or not permitted). Check GEMINI_MODELS and the API key plan.');
      permanent.errorCategory = ErrorCategories.MODEL_UNAVAILABLE;
      permanent.retryable = false;
      throw permanent;
    }
    const waitMs = Math.max(MinimumCooldownMs, ActiveUntilMs(soonest) - at);
    const cooling = new Error('All usable Gemini models are cooling down; the next is available in about ' + Math.ceil(waitMs / 1000) + ' seconds.');
    cooling.status = soonest.cooldownStatus || 503;
    cooling.retryable = true;
    cooling.retryAfterMs = waitMs;
    if (soonest.cooldownKind) cooling.quotaKind = soonest.cooldownKind;
    cooling.errorCategory = soonest.cooldownKind === 'daily' ? ErrorCategories.QUOTA_DAILY
      : soonest.cooldownStatus === 429 ? ErrorCategories.QUOTA_RATE
        : soonest.cooldownStatus === 502 || soonest.cooldownStatus === 503 || soonest.cooldownStatus === 504
          ? ErrorCategories.PROVIDER_CAPACITY : ErrorCategories.PROVIDER_ERROR;
    throw cooling;
  }

  function RecordSuccess(model, latencyMs) {
    const record = records.get(model);
    if (!record) return;
    record.successCount += 1;
    record.consecutiveFailures = 0;
    record.totalLatencyMs += Math.max(0, Number(latencyMs) || 0);
    record.lastSuccessAt = new Date(clock()).toISOString();
    Persist(record);
  }

  // I record one failed attempt on a model and apply the right cooldown. Failures that are not the model's fault
  // (bad key, bad request, task budget) are counted nowhere and never cool a model down.
  function RecordFailure(model, classification, error) {
    const record = records.get(model);
    if (!record || !classification || !IsModelSpecificFailure(classification.category)) return;
    const at = clock();
    record.failureCount += 1;
    record.lastFailureAt = new Date(at).toISOString();
    record.lastErrorCode = classification.errorCode;
    const category = classification.category;

    if (category === ErrorCategories.INVALID_RESPONSE) {
      record.invalidResponseCount += 1;
      Persist(record);
      return;
    }
    if (category === ErrorCategories.MODEL_UNAVAILABLE) {
      record.disabledUntilMs = at + ModelUnavailableDisableMs;
      Persist(record);
      return;
    }

    record.consecutiveFailures += 1;
    if (category === ErrorCategories.TIMEOUT) record.timeoutCount += 1;
    if (category === ErrorCategories.QUOTA_DAILY || category === ErrorCategories.QUOTA_RATE) record.rateLimitCount += 1;

    let cooldownMs = Number.isFinite(error && error.retryAfterMs) ? error.retryAfterMs : 15000;
    if (category === ErrorCategories.QUOTA_DAILY) {
      // Daily quota resets at midnight Pacific; do not touch this model again before then.
      cooldownMs = typeof dailyResetDelayMs === 'function' ? dailyResetDelayMs(new Date(at)) : Math.max(cooldownMs, 60 * 60 * 1000);
    } else if (category === ErrorCategories.QUOTA_RATE) {
      cooldownMs = Math.max(cooldownMs, 30000);
    } else {
      // Exponential growth with each consecutive failure, plus jitter, capped.
      const grown = Math.min(FailureCooldownMaxMs, FailureCooldownBaseMs * Math.pow(2, record.consecutiveFailures - 1));
      cooldownMs = Math.max(cooldownMs, grown);
    }
    cooldownMs = Math.round(cooldownMs * (1 + roll() * 0.1));
    record.cooldownUntilMs = at + Math.max(MinimumCooldownMs, cooldownMs);
    record.cooldownStatus = Number.isInteger(error && error.status) ? error.status : 503;
    record.cooldownKind = category === ErrorCategories.QUOTA_DAILY ? 'daily' : (error && error.quotaKind) || null;
    Persist(record);
  }

  // I return counters only, for HR diagnostics. No prompts, keys or personal data are ever included.
  function GetSnapshot() {
    const at = clock();
    return configuredModels.map((model) => {
      const record = records.get(model);
      const attempts = record.successCount + record.failureCount;
      return {
        model,
        isAvailable: ActiveUntilMs(record) <= at,
        cooldownStatus: record.cooldownStatus,
        cooldownKind: record.cooldownKind,
        cooldownSecondsRemaining: Math.max(0, Math.ceil((record.cooldownUntilMs - at) / 1000)),
        disabledSecondsRemaining: Math.max(0, Math.ceil((record.disabledUntilMs - at) / 1000)),
        successCount: record.successCount,
        failureCount: record.failureCount,
        timeoutCount: record.timeoutCount,
        rateLimitCount: record.rateLimitCount,
        invalidResponseCount: record.invalidResponseCount,
        successRate: attempts ? Math.round((record.successCount / attempts) * 1000) / 10 : null,
        averageLatencyMs: record.successCount ? Math.round(record.totalLatencyMs / record.successCount) : null,
        lastErrorCode: record.lastErrorCode,
        lastSuccessAt: record.lastSuccessAt,
        lastFailureAt: record.lastFailureAt,
      };
    });
  }

  return { OrderModels, RecordSuccess, RecordFailure, GetSnapshot, GetPacingMs };
}

module.exports = { CreateModelSelector, TaskModelPreferences };
