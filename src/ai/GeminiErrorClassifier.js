'use strict';

// I decide, in one place, what a failed Gemini call means: is it worth retrying, should another model be tried,
// or is something configured wrongly so that retrying only wastes quota? Every queue and the client share this.
const ErrorCategories = Object.freeze({
  AUTH: 'AUTH',                         // bad/missing key or key not allowed: permanent until configuration changes
  BAD_REQUEST: 'BAD_REQUEST',           // HTTP 400 (not a key problem): our request is wrong, retrying cannot help
  MODEL_UNAVAILABLE: 'MODEL_UNAVAILABLE', // HTTP 404, or 403 for one model: that model is wrong or not allowed
  QUOTA_DAILY: 'QUOTA_DAILY',
  QUOTA_RATE: 'QUOTA_RATE',
  PROVIDER_CAPACITY: 'PROVIDER_CAPACITY', // 502/503/504
  PROVIDER_ERROR: 'PROVIDER_ERROR',     // other 5xx
  TIMEOUT: 'TIMEOUT',
  NETWORK: 'NETWORK',
  TASK_BUDGET: 'TASK_BUDGET',           // the whole task ran out of its time budget
  INVALID_RESPONSE: 'INVALID_RESPONSE', // unreadable JSON, incomplete output or failed evidence validation
  UNKNOWN: 'UNKNOWN',
});

// INVALID_RESPONSE is deliberately NOT here: it is retried a limited number of times by the queue, not with
// the full provider-outage budget. See the queue's failure policy.
const RetryableCategories = new Set([
  ErrorCategories.QUOTA_DAILY, ErrorCategories.QUOTA_RATE, ErrorCategories.PROVIDER_CAPACITY, ErrorCategories.PROVIDER_ERROR,
  ErrorCategories.TIMEOUT, ErrorCategories.NETWORK, ErrorCategories.TASK_BUDGET,
]);

// I remove anything that looks like an API key from text before it is logged or stored.
function ScrubSecrets(value, extraSecret) {
  let text = String(value === undefined || value === null ? '' : value);
  const secrets = Array.isArray(extraSecret) ? extraSecret : [extraSecret];
  for (const secret of secrets) {
    if (secret && String(secret).length >= 8) text = text.split(String(secret)).join('[key removed]');
  }
  return text
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[key removed]')
    .replace(/(x-goog-api-key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[key removed]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[key removed]')
    .replace(/\bgsk_[A-Za-z0-9_-]{20,}\b/g, '[key removed]')
    .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s,;'"}]+/gi, '$1[key removed]');
}

function IsApiKeyProblem(error) {
  const text = String((error && (error.providerMessage || error.message)) || '');
  return /api[ _-]?key|API_KEY_INVALID|API key not valid|permission[ _]denied.*key|invalid authentication/i.test(text);
}

// I turn any failure into { category, retryable, errorCode }. A provider-side or network problem is retryable; a
// configuration problem is permanent. An unexpected programming error (a plain TypeError, say) is deliberately
// NOT retryable, so a code bug is reported instead of being repeated.
function ClassifyFailure(error) {
  if (!error) return { category: ErrorCategories.UNKNOWN, retryable: false, errorCode: 'UNKNOWN' };
  if (error.errorCategory && ErrorCategories[error.errorCategory]) {
    const known = error.errorCategory;
    return { category: known, retryable: error.retryable === false ? false : RetryableCategories.has(known), errorCode: known };
  }
  const status = Number.isInteger(error.status) ? error.status : null;
  let category = ErrorCategories.UNKNOWN;
  if (status === 401 || ((status === 400 || status === 403) && IsApiKeyProblem(error))) category = ErrorCategories.AUTH;
  else if (status === 403) category = ErrorCategories.MODEL_UNAVAILABLE;
  else if (status === 404) category = ErrorCategories.MODEL_UNAVAILABLE;
  else if (status === 400 || status === 413 || status === 422) category = ErrorCategories.BAD_REQUEST;
  else if (status === 429) category = error.quotaKind === 'daily' ? ErrorCategories.QUOTA_DAILY : ErrorCategories.QUOTA_RATE;
  else if (status === 408) category = ErrorCategories.TIMEOUT;
  else if (status === 502 || status === 503 || status === 504) category = ErrorCategories.PROVIDER_CAPACITY;
  else if (status !== null && status >= 500 && status <= 599) category = ErrorCategories.PROVIDER_ERROR;
  else if (error.name === 'TimeoutError') category = ErrorCategories.TIMEOUT;
  else if (error.name === 'NetworkError') category = ErrorCategories.NETWORK;
  else if (error.fallbackEligible === true || error.unusableResponse === true) category = ErrorCategories.INVALID_RESPONSE;
  const retryable = error.retryable === false ? false : RetryableCategories.has(category);
  return { category, retryable, errorCode: category };
}

// A failure that is the model's own fault (not the key's, the request's or the task budget's).
function IsModelSpecificFailure(category) {
  return category !== ErrorCategories.AUTH && category !== ErrorCategories.BAD_REQUEST && category !== ErrorCategories.TASK_BUDGET;
}

// I pick the wait before the next attempt: exponential growth from baseMs capped at maxMs, never shorter than
// what the provider asked for (a daily-quota wait may be longer than maxMs on purpose), plus up to 15% jitter.
function CalculateRetryDelayMs({ error, attempt, baseMs, maxMs, explicitDelays, random }) {
  const index = Math.max(0, (Number(attempt) || 1) - 1);
  const scheduled = Array.isArray(explicitDelays) && explicitDelays.length
    ? explicitDelays[Math.min(index, explicitDelays.length - 1)]
    : Math.min(maxMs, baseMs * Math.pow(4, index));
  const providerDelay = error && Number.isFinite(error.retryAfterMs) ? Math.max(0, error.retryAfterMs) : 0;
  const delay = Math.max(scheduled, providerDelay);
  const jitter = (typeof random === 'function' ? random() : Math.random()) * 0.15;
  return Math.max(1, Math.round(delay + delay * jitter));
}

module.exports = { ErrorCategories, ClassifyFailure, IsModelSpecificFailure, CalculateRetryDelayMs, ScrubSecrets };
