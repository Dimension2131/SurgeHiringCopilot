'use strict';

const InterviewRules = Object.freeze({
  DAY_START_TIME: '09:00',
  DAY_END_TIME: '17:00',
  INTERVIEW_DURATION_MINUTES: 60,
  LONGEST_WAIT_DAYS: 45,
  SEARCH_HORIZON_DAYS: 120,
});

const SuggestionOutcomes = Object.freeze({
  AVAILABLE: 'AVAILABLE',
  WAIT: 'WAIT',
  ESCALATED: 'ESCALATED',
  NOBODY: 'NOBODY',
});

const SuggestionWarnings = Object.freeze({
  REQUESTED_DATE_NOT_WORKING: 'REQUESTED_DATE_NOT_WORKING',
  NO_HOLIDAY_DATA: 'NO_HOLIDAY_DATA',
  AFTER_TARGET_START_DATE: 'AFTER_TARGET_START_DATE',
  PANEL_SHORT: 'PANEL_SHORT',
});

module.exports = { InterviewRules, SuggestionOutcomes, SuggestionWarnings };
