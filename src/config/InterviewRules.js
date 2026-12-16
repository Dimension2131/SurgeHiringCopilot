'use strict';

// I keep the numbers and codes behind interviewer suggestion here, so they can be changed in one place.
const InterviewRules = Object.freeze({
  // Working hours, company time (Asia/Colombo). An interview must start and end inside them.
  DAY_START_TIME: '09:00',
  DAY_END_TIME: '17:00',
  INTERVIEW_DURATION_MINUTES: 60,
  // I wait this long for the right level before asking someone higher up.
  LONGEST_WAIT_DAYS: 45,
  // I stop looking for a free date this far ahead.
  SEARCH_HORIZON_DAYS: 120,
});

// I describe how a suggestion was reached.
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
