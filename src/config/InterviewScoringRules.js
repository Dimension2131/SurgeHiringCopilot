'use strict';

// I keep the numbers, codes and wording behind interview scoring here, so they can change in one place.
const ScoreLimits = Object.freeze({
  MIN_SCORE: 1,
  MAX_SCORE: 5,
  NOTE_MAX_CHARACTERS: 1000,
  LIST_MAX_ROWS: 200,
});

// A rubric row is either something I can read from a CV (a skill) or something only an interview can show
// (Communication and the other general criteria). VacancyStore.js stores these two words in assessment_scope.
const RubricScopes = Object.freeze({
  CV: 'CV',
  INTERVIEW: 'INTERVIEW',
});

// I say which part of the rubric each interviewer-run phase scores, until Phase 11a replaces this table. Only
// the Intern template is mapped, because the other templates' phases have not been designed yet. The key is the
// requisition's seniority, then the phase name from DefaultInterviewTemplates.js.
const PhaseRubricScopesBySeniority = Object.freeze({
  INTERN: Object.freeze({
    'Assignment project': RubricScopes.CV,
    'General interview': RubricScopes.INTERVIEW,
  }),
});

// I describe where a sheet stands: open for scoring, too early, or closed for good reasons.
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

// I find the part of the rubric a phase scores, or null when the phase has no mapping yet.
function FindRubricScopeForPhase(seniority, phaseName) {
  const phaseScopes = PhaseRubricScopesBySeniority[seniority];
  return (phaseScopes && phaseScopes[phaseName]) || null;
}

module.exports = { ScoreLimits, RubricScopes, PhaseRubricScopesBySeniority, ScoringStates, ScoringStateMessages, ScoringMessages, FindRubricScopeForPhase };
