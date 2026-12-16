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

// I give the reason a person cannot be picked by hand for a date and time. The picker greys them out and shows it.
const ChoiceUnavailableReasons = Object.freeze({
  NOT_WORKING_DATE: 'That date is a weekend or a blocking holiday.',
  ON_LEAVE: 'On leave that day.',
  CLASHING: 'Already booked at that time.',
  BUSY: 'Busy at that time.',
  DECLINED: 'Declined this phase already.',
});

// I keep the wording for the manual pick that is not a reason on a single person.
const ChoiceMessages = Object.freeze({
  CHOOSE_INTERVIEWER: 'Choose an interviewer.',
  NOT_QUALIFIED: 'That person cannot interview this phase. Choose someone from the list.',
  NO_LONGER_FREE: 'The list changed while you were looking, so nothing was booked. Open the list again.',
});

// I offer bulk planning these start times (assumed: 09:00 to 17:00 working hours, one-hour slots).
const BulkStartTimes = Object.freeze(['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00']);

// I keep the reasons and field messages of bulk planning together.
const BulkMessages = Object.freeze({
  CHOOSE_VACANCY: 'Choose a vacancy.',
  CHOOSE_CANDIDATES: 'Choose between 1 and 20 candidates.',
  CHOOSE_DATES: 'Choose between 1 and 10 working days, starting from tomorrow.',
  NOTHING_TO_BOOK: 'There is nothing to book. Make a new plan.',
  WRONG_VACANCY: 'This candidate does not belong to that vacancy.',
  NO_SLOT: 'Nobody can take an interview on the chosen days.',
  WAIT_FOR_LEVEL: 'Nobody at the right level is free on the chosen days, but someone is free soon. Add more days.',
  HIGHER_LEVEL: 'One level higher, because nobody at the right level is free in time.',
  SLOT_NOT_PLANNABLE: 'That day or time is not one of the chosen slots.',
  CHANGED: 'The plan changed for this candidate, so it was not booked. Make a new plan.',
  PANEL_NO_SLOT: 'Not enough people are free for a panel of {size} on the chosen days.',
  PANEL_WAIT_FOR_LEVEL: 'Not enough people at the right level are free for a panel of {size} on the chosen days, but they are free soon. Add more days.',
});

const BookingLimits = Object.freeze({
  BULK_MAX_CANDIDATES: 20,
  BULK_MAX_DATES: 10,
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
  PANEL_SHORT: 'Fewer people than the panel size are free, so this panel is smaller than asked.',
});

// I keep the wording for interview panels: choosing members, replacing one and removing one.
const PanelMessages = Object.freeze({
  CHOOSE_SIZE: 'Choose a panel of 1 to 4.',
  CHOOSE_MEMBERS: 'Choose 1 to 4 different people.',
  NO_PANEL: 'That phase has no live panel.',
  NO_OPEN_SEAT: 'Every seat on this panel is already filled.',
  NOT_IN_PANEL: 'That person is not on this panel.',
  KEEP_ONE: 'A panel keeps at least one interviewer. Cancel the interview instead.',
});

// I keep the subject of the message an interviewer gets when a rejection cancels their interview.
const BookingCancelledForInterviewer = Object.freeze({ SUBJECT: 'An interview was cancelled' });

module.exports = { PanelMessages, BookingCancelledForInterviewer, BookingStatuses, ActiveBookingStatuses, BookingLimits, ChoiceUnavailableReasons, ChoiceMessages, SuggestionOutcomeMessages, SuggestionWarningMessages, BulkStartTimes, BulkMessages };
