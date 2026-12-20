'use strict';

const ScoreLimits = Object.freeze({
  MIN_SCORE: 1,
  MAX_SCORE: 5,
  NOTE_MAX_CHARACTERS: 1000,
  LIST_MAX_ROWS: 200,
});

const RubricScopes = Object.freeze({
  CV: 'CV',
  INTERVIEW: 'INTERVIEW',
});

const ScoringStates = Object.freeze({
  OPEN: 'OPEN',
  NOT_YET: 'NOT_YET',
  CLOSED: 'CLOSED',
});

const ScoringStateMessages = Object.freeze({
  OPEN: '',
  NOT_YET: 'You can score this interview once its date has arrived.',
  CLOSED: 'Scoring is closed, because the candidate has moved on or the vacancy is no longer open. The saved scores are kept.',
});

const ScoringMessages = Object.freeze({
  NO_ACCESS: "You don't have access to that.",
  NOT_FOUND: 'That interview was not found.',
  CRITERIA_NOT_SET: 'The criteria for this interview phase are not set yet, so it cannot be scored.',
  NOT_INTERVIEWER_RUN: 'Only phases run by an interviewer are scored here.',
  CRITERION_NOT_IN_PHASE: 'That criterion is not part of this interview.',
  FIX_FIELDS: 'Please fix the highlighted fields.',
});

module.exports = { ScoreLimits, RubricScopes, ScoringStates, ScoringStateMessages, ScoringMessages };
