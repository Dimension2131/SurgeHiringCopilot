'use strict';

// I keep the codes, limits and wording behind interview booking here, so they can change in one place.
const BookingStatuses = Object.freeze({
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  DECLINED: 'DECLINED',
  CANCELLED: 'CANCELLED',
});

// A booking in one of these statuses holds the interviewer's time. A declined or cancelled one frees it.
const ActiveBookingStatuses = Object.freeze([BookingStatuses.PENDING, BookingStatuses.ACCEPTED]);

const BookingLimits = Object.freeze({
  DECLINE_REASON_MAX_CHARACTERS: 300,
  LIST_MAX_ROWS: 200,
});

// I explain, in words HR can act on, why a suggestion is not simply "the date you asked for".
const SuggestionOutcomeMessages = Object.freeze({
  AVAILABLE: '',
  WAIT: 'The suggested date is later than the one you asked for, because nobody at the right level is free sooner.',
  ESCALATED: 'Nobody at the right level is free in time, so this suggestion is one level higher.',
  NOBODY: 'Nobody is available for this interview. People who already declined it are left out. Try another date, or cancel.',
});

const SuggestionWarningMessages = Object.freeze({
  REQUESTED_DATE_NOT_WORKING: 'The date you asked for is a weekend or a blocking holiday.',
  NO_HOLIDAY_DATA: 'No holidays are loaded for that year, so holidays could not be checked.',
  AFTER_TARGET_START_DATE: "The suggested date is after the requisition's target start date.",
});

module.exports = { BookingStatuses, ActiveBookingStatuses, BookingLimits, SuggestionOutcomeMessages, SuggestionWarningMessages };
