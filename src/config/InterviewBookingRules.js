'use strict';

const BookingStatuses = Object.freeze({
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  DECLINED: 'DECLINED',
  CANCELLED: 'CANCELLED',
});

const ActiveBookingStatuses = Object.freeze([BookingStatuses.PENDING, BookingStatuses.ACCEPTED]);

const ChoiceUnavailableReasons = Object.freeze({
  NOT_WORKING_DATE: 'That date is a weekend or a blocking holiday.',
  ON_LEAVE: 'On leave that day.',
  CLASHING: 'Already booked at that time.',
  BUSY: 'Busy at that time.',
  DECLINED: 'Declined this phase already.',
});

const ChoiceMessages = Object.freeze({
  CHOOSE_INTERVIEWER: 'Choose an interviewer.',
  NOT_QUALIFIED: 'That person cannot interview this phase. Choose someone from the list.',
  NO_LONGER_FREE: 'The list changed while you were looking, so nothing was booked. Open the list again.',
});

const BulkStartTimes = Object.freeze(['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00']);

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

const PanelMessages = Object.freeze({
  CHOOSE_SIZE: 'Choose a panel of 1 to 4.',
  CHOOSE_MEMBERS: 'Choose 1 to 4 different people.',
  NO_PANEL: 'That phase has no live panel.',
  NO_OPEN_SEAT: 'Every seat on this panel is already filled.',
  NOT_IN_PANEL: 'That person is not on this panel.',
  KEEP_ONE: 'A panel keeps at least one interviewer. Cancel the interview instead.',
});

const BookingCancelledForInterviewer = Object.freeze({ SUBJECT: 'An interview was cancelled' });

const InterviewerDeactivated = Object.freeze({
  REASON: 'The interviewer account was deactivated.',
  HR_SUBJECT: 'An interviewer was deactivated',
  CANDIDATE_NEXT_STEP: 'One of the interviewers is no longer available. HR will find a replacement and confirm the interview again.',
});

module.exports = { PanelMessages, BookingCancelledForInterviewer, InterviewerDeactivated, BookingStatuses, ActiveBookingStatuses, BookingLimits, ChoiceUnavailableReasons, ChoiceMessages, SuggestionOutcomeMessages, SuggestionWarningMessages, BulkStartTimes, BulkMessages };
