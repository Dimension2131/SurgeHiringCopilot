'use strict';

// Owns the per-model thinking capabilities and the per-task request settings (output cap, timeout share, thinking level).

// Thinking levels each model accepts (from Google's thinking docs; unverified against the live API). A model missing
// here, or with an empty list, never receives a thinkingConfig. gemini-3.5-flash-lite is deliberately empty: what it
// accepts is unknown, so nothing is sent. gemini-4-hydrogen rejects thinking_budget and MINIMAL, so only levels are used.
const ModelThinkingLevels = Object.freeze({
  'gemini-4-hydrogen': Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'XHIGH']),
  'gemini-3.8-flash': Object.freeze(['LOW', 'MEDIUM', 'HIGH']),
  'gemini-3.5-flash-lite': Object.freeze([]),
});

const LevelOrder = Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'XHIGH']);

// Limit: maxOutputTokens covers thinking plus visible output on thinking models, so each cap is the expected visible
// output plus headroom for LOW/MEDIUM thinking. timeoutFactor multiplies GEMINI_TIMEOUT_MS for that task.
const TaskProfiles = Object.freeze({
  'skill list': { thinkingLevel: 'LOW', maxOutputTokens: 8192, timeoutFactor: 1 },
  'application assessment': { thinkingLevel: 'MEDIUM', maxOutputTokens: 24576, timeoutFactor: 3 },
  'outcome message': { thinkingLevel: 'LOW', maxOutputTokens: 4096, timeoutFactor: 1 },
  'rubric descriptions': { thinkingLevel: 'LOW', maxOutputTokens: 20480, timeoutFactor: 2 },
  'interview questions': { thinkingLevel: 'LOW', maxOutputTokens: 12288, timeoutFactor: 2 },
  'interview summary': { thinkingLevel: 'LOW', maxOutputTokens: 8192, timeoutFactor: 1.5 },
  'advert generation': { thinkingLevel: 'LOW', maxOutputTokens: 12288, timeoutFactor: 3 },
});

const DefaultTaskProfile = Object.freeze({ thinkingLevel: 'LOW', maxOutputTokens: 4096, timeoutFactor: 1 });

// Returns the settings for a request purpose such as 'application assessment'.
function GetTaskProfile(purpose) {
  return TaskProfiles[purpose] || DefaultTaskProfile;
}

// Returns the thinking level to send, or null when the model takes none. A wanted level the model lacks falls back to
// the highest supported level below it; nothing is sent when no such level exists.
function ResolveThinkingLevel(model, wanted) {
  const supported = ModelThinkingLevels[model];
  if (!supported || !supported.length || !wanted) return null;
  if (supported.includes(wanted)) return wanted;
  const lower = LevelOrder.slice(0, LevelOrder.indexOf(wanted)).reverse().find((level) => supported.includes(level));
  return lower || null;
}

module.exports = { GetTaskProfile, ResolveThinkingLevel, ModelThinkingLevels, TaskProfiles };
