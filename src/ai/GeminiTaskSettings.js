'use strict';


const ModelThinkingLevels = Object.freeze({
  'gemini-4-hydrogen': Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'XHIGH']),
  'gemini-3.8-flash': Object.freeze(['LOW', 'MEDIUM', 'HIGH']),
  'gemini-3.5-flash-lite': Object.freeze([]),
});

const LevelOrder = Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'XHIGH']);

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

function GetTaskProfile(purpose) {
  return TaskProfiles[purpose] || DefaultTaskProfile;
}

function ResolveThinkingLevel(model, wanted) {
  const supported = ModelThinkingLevels[model];
  if (!supported || !supported.length || !wanted) return null;
  if (supported.includes(wanted)) return wanted;
  const lower = LevelOrder.slice(0, LevelOrder.indexOf(wanted)).reverse().find((level) => supported.includes(level));
  return lower || null;
}

module.exports = { GetTaskProfile, ResolveThinkingLevel, ModelThinkingLevels, TaskProfiles };
