'use strict';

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

const RetryableCategories = new Set([
  ErrorCategories.QUOTA_DAILY, ErrorCategories.QUOTA_RATE, ErrorCategories.PROVIDER_CAPACITY, ErrorCategories.PROVIDER_ERROR,
  ErrorCategories.TIMEOUT, ErrorCategories.NETWORK, ErrorCategories.TASK_BUDGET,
]);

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

function IsModelSpecificFailure(category) {
  return category !== ErrorCategories.AUTH && category !== ErrorCategories.BAD_REQUEST && category !== ErrorCategories.TASK_BUDGET;
}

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
