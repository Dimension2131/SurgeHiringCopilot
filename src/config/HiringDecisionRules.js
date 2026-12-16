'use strict';

const { ApplicationStatuses } = require('./ApplicationWorkflow');

// I keep the words and limits behind the hiring manager's final decision here, so they change in one place.
const FinalDecisions = Object.freeze({
  HIRE: 'HIRE',
  NO_HIRE: 'NO_HIRE',
});

// I say which application stage each decision leads to. The stage locks interview scoring by itself.
const StageAfterDecision = Object.freeze({
  HIRE: ApplicationStatuses.HIRED,
  NO_HIRE: ApplicationStatuses.NOT_SELECTED,
});

const DecisionLimits = Object.freeze({
  NOTE_MAX_CHARACTERS: 300,
  LIST_MAX_ROWS: 200,
  AVERAGE_DECIMAL_PLACES: 2,
});

const DecisionMessages = Object.freeze({
  NO_ACCESS: "You don't have access to that.",
  NOT_FOUND: 'That application was not found.',
  FIX_FIELDS: 'Please fix the highlighted fields.',
  CHOOSE_DECISION: 'Choose hire or no hire.',
  NOTE_TOO_LONG: 'Keep the note to 300 characters or fewer.',
  NOTE_NOT_TEXT: 'The note must be text.',
  ALREADY_DECIDED: 'A final decision was already recorded for this application.',
  NOT_OPEN: 'This application is no longer waiting for a decision, or its vacancy is closed.',
  NO_INTERVIEWS: 'No interview has been accepted yet, so there are no scores to decide on.',
  CRITERIA_NOT_SET: 'The scoring criteria for this interview phase are not set yet, so it cannot be scored.',
  NOTHING_TO_WITHDRAW: 'There is no recorded decision to withdraw for this application.',
  ALREADY_SENT: 'HR has already sent the outcome to the candidate, so this decision can no longer be withdrawn.',
  MISSING_PREFIX: 'These interviews are not fully scored yet: ',
  VACANCY_FULL: 'All positions on this vacancy are already taken by recorded hire decisions, so another hire cannot be recorded.',
  PANEL_HIDDEN_PREFIX: 'Panel scores stay hidden until every member has scored. ',
});

// I name the panel size at or below which a phase has one interviewer only, so nothing is hidden from anyone.
const PanelScoreLimits = Object.freeze({
  SINGLE_INTERVIEWER_SIZE: 1,
});

// I name the history entry and its wording for the moment the last position is filled and the vacancy closes.
const VacancyClosure = Object.freeze({
  EVENT_TYPE: 'FILLED',
  COMMENT: 'All positions were filled, so the vacancy closed.',
});

module.exports = { FinalDecisions, StageAfterDecision, DecisionLimits, DecisionMessages, PanelScoreLimits, VacancyClosure };
