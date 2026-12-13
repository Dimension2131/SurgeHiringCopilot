'use strict';

// I run interview booking: HR asks for a suggestion and books it, and the suggested interviewer accepts or
// declines. I never let anyone pick an interviewer. I work the suggestion out again on the server every time,
// so what HR confirms is what is saved.
const { BookingStatuses, BookingLimits, SuggestionOutcomeMessages, SuggestionWarningMessages } = require('../config/InterviewBookingRules');
const { InterviewRules, SuggestionOutcomes } = require('../config/InterviewRules');
const { CanBookInterviews, CanRespondToInterviews, CanViewOwnInterviews } = require('../config/InterviewPermissions');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { SuggestInterviewer, IsClashing } = require('./InterviewerSuggestion');
const { FormatCompanyDate } = require('../holidays/HolidayService');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');

const NoAccessMessage = "You don't have access to that.";
const ChangedMessage = 'The suggestion changed while you were looking, so nothing was booked. Ask for a new suggestion.';

// I say whether a value is a whole number above zero. I use it for every id that arrives from a browser.
function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

// I use one response shape for the expected failures.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function CreateInterviewBookingService({ bookingStore, interviewerStore, leaveStore, holidayService, logger, messageService = { SendMessage() {} }, findHeldApplicationIds = () => [], getCurrentTime = () => new Date() }) {
  // I work out today's date in Sri Lanka.
  function FindTodayDate() {
    return FormatCompanyDate(getCurrentTime());
  }

  // I describe a booking's phase, date and time in one sentence for a message. I never name the interviewer.
  function DescribeBookingForMessage(parties) {
    return parties.jobTitle + ' (' + (parties.phaseName || 'interview') + ') on ' + parties.interviewDate + ' at ' + parties.startTime +
      ' Sri Lanka time, ' + parties.durationMinutes + ' minutes';
  }

  // I tell the candidate their date once the interviewer has accepted it.
  function TellCandidateTheDate(bookingId) {
    const parties = bookingStore.FindBookingParties(bookingId);
    if (!parties) return;
    messageService.SendMessage({ userId: parties.candidateId, subject: 'Your interview date',
      body: 'Your interview for ' + DescribeBookingForMessage(parties) + ' is set. Please open My applications and accept it.' });
  }

  // I tell the candidate that a date they could see has been cancelled.
  function TellCandidateOfCancellation(bookingId) {
    const parties = bookingStore.FindBookingParties(bookingId);
    if (!parties) return;
    messageService.SendMessage({ userId: parties.candidateId, subject: 'Your interview was cancelled',
      body: 'Your interview for ' + DescribeBookingForMessage(parties) + ' has been cancelled. HR will be in touch about a new date.' });
  }

  // I put the neutral label in place of a candidate name, because interviewers never see names here.
  function AddAnonymousLabel(row) {
    return Object.assign({}, row, { label: AnonymousLabelPrefix + row.applicationId });
  }

  // I check the two ids that say which application phase is being booked.
  function FindIdProblems(body) {
    const fields = {};
    if (!IsPositiveInteger(body.applicationId)) fields.applicationId = 'Choose an application.';
    if (!IsPositiveInteger(body.phasePosition)) fields.phasePosition = 'Choose an interview phase.';
    return fields;
  }

  // I check that this application phase can be booked at all, and return what the suggestion needs to know.
  function FindBookablePhase(applicationId, phasePosition) {
    const context = bookingStore.FindBookingContext(applicationId);
    if (!context) return Refuse(404, 'That application was not found.');
    if (context.applicationStatus !== ApplicationStatuses.SHORTLISTED || context.requestStatus !== RequestStatuses.VACANCY_OPEN) {
      return Refuse(409, 'Only a shortlisted application on an open vacancy can be booked.');
    }
    const phase = bookingStore.FindTemplatePhase(context.templateId, phasePosition);
    if (!phase) return Refuse(404, 'That interview phase was not found.');
    if (phase.interviewerKind !== InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL) {
      return Refuse(409, 'That phase is not run by an interviewer, so it needs no booking.');
    }
    if (bookingStore.ListActiveBookingsForApplication(applicationId).some((booking) => booking.phasePosition === phasePosition)) {
      return Refuse(409, 'That phase already has a live booking. Cancel it first.');
    }
    return { ok: true, context, phase };
  }

  // I ask the suggestion rules for an interviewer, leaving out everyone who already declined this phase.
  function WorkOutSuggestion(applicationId, phasePosition, context, body) {
    const declinedIds = bookingStore.ListDeclinedInterviewerIds(applicationId, phasePosition);
    const todayDate = FindTodayDate();
    const interviewers = interviewerStore.ListByJobRole(context.jobRoleId).filter((person) => !declinedIds.includes(person.id));
    const suggestion = SuggestInterviewer({
      interviewers,
      candidateSeniority: context.seniority,
      requestedDate: body.requestedDate,
      startTime: body.startTime,
      todayDate,
      holidayCalendar: holidayService,
      bookedInterviews: bookingStore.ListActiveBookingsFrom(todayDate),
      leaveDays: leaveStore.ListLeaveDaysFrom(todayDate),
      targetStartDate: context.targetStartDate,
    });
    return { suggestion, interviewers };
  }

  // I turn a suggestion into what the page shows: the person's name and plain-English notes.
  function DescribeSuggestion(suggestion, interviewers, startTime) {
    const notes = [SuggestionOutcomeMessages[suggestion.outcome]]
      .concat(suggestion.warnings.map((warning) => SuggestionWarningMessages[warning]))
      .filter(Boolean);
    if (suggestion.outcome === SuggestionOutcomes.NOBODY) return { outcome: suggestion.outcome, notes };
    const interviewer = interviewers.find((person) => person.id === suggestion.interviewerId);
    return {
      outcome: suggestion.outcome,
      interviewerId: suggestion.interviewerId,
      interviewerName: interviewer.displayName,
      level: suggestion.level,
      interviewDate: suggestion.interviewDate,
      startTime,
      durationMinutes: InterviewRules.INTERVIEW_DURATION_MINUTES,
      notes,
    };
  }

  // I give HR the suggestion for one application phase. Nothing is saved.
  function SuggestBooking(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const idProblems = FindIdProblems(input);
    if (Object.keys(idProblems).length > 0) return Refuse(400, 'Please fix the highlighted fields.', idProblems);
    const found = FindBookablePhase(input.applicationId, input.phasePosition);
    if (!found.ok) return found;
    const { suggestion, interviewers } = WorkOutSuggestion(input.applicationId, input.phasePosition, found.context, input);
    if (!suggestion.ok) return Refuse(suggestion.status, suggestion.error, suggestion.fields);
    return { ok: true, status: 200, suggestion: DescribeSuggestion(suggestion, interviewers, input.startTime) };
  }

  // I save the booking HR confirmed, but only if the suggestion is still exactly what HR saw. I check and save
  // in one unit, so two HR users can never book the same person for the same hour.
  function BookInterview(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const fields = FindIdProblems(input);
    if (!IsPositiveInteger(input.expectedInterviewerId)) fields.expectedInterviewerId = 'Ask for a suggestion first.';
    if (typeof input.expectedDate !== 'string') fields.expectedDate = 'Ask for a suggestion first.';
    if (Object.keys(fields).length > 0) return Refuse(400, 'Please fix the highlighted fields.', fields);

    return bookingStore.RunAsOneUnit(() => {
      const found = FindBookablePhase(input.applicationId, input.phasePosition);
      if (!found.ok) return found;
      const { suggestion } = WorkOutSuggestion(input.applicationId, input.phasePosition, found.context, input);
      if (!suggestion.ok) return Refuse(suggestion.status, suggestion.error, suggestion.fields);
      if (suggestion.outcome === SuggestionOutcomes.NOBODY) return Refuse(409, SuggestionOutcomeMessages.NOBODY);
      if (suggestion.interviewerId !== input.expectedInterviewerId || suggestion.interviewDate !== input.expectedDate) {
        return Refuse(409, ChangedMessage);
      }
      // The candidate cannot be in two interviews at once, even for different phases.
      const clashesWithCandidate = bookingStore.ListActiveBookingsForApplication(input.applicationId)
        .some((booking) => IsClashing(booking, suggestion.interviewDate, input.startTime));
      if (clashesWithCandidate) return Refuse(409, 'This candidate already has another interview at that time.');

      const saved = bookingStore.InsertBooking({
        applicationId: input.applicationId,
        phasePosition: input.phasePosition,
        interviewerId: suggestion.interviewerId,
        interviewDate: suggestion.interviewDate,
        startTime: input.startTime,
        durationMinutes: InterviewRules.INTERVIEW_DURATION_MINUTES,
        bookedBy: user.id,
      });
      if (!saved.ok) return Refuse(409, 'That interviewer is already booked at that time.');
      logger.LogInfo('Interview booking ' + saved.bookingId + ' created by user ' + user.id + '.');
      return { ok: true, status: 201, bookingId: saved.bookingId };
    });
  }

  // I let HR cancel a booking that is still pending or accepted. A cancel is not a decline, so it excludes nobody.
  function CancelBooking(user, bookingId) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const existing = IsPositiveInteger(bookingId) ? bookingStore.FindBookingById(bookingId) : null;
    if (!existing) return Refuse(404, 'That booking was not found.');
    if (!bookingStore.CancelBooking(bookingId)) return Refuse(409, 'That booking can no longer be cancelled.');
    // Only a booking the interviewer had accepted was visible to the candidate, so only then do I message them.
    if (existing.status === BookingStatuses.ACCEPTED) TellCandidateOfCancellation(bookingId);
    logger.LogInfo('Interview booking ' + bookingId + ' cancelled by user ' + user.id + '.');
    return { ok: true, status: 200 };
  }

  // I let an interviewer answer one of their own pending bookings. Someone else's booking looks like it does not exist.
  function AnswerBooking(user, bookingId, newStatus, declineReason) {
    if (!CanRespondToInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const booking = IsPositiveInteger(bookingId) ? bookingStore.FindBookingById(bookingId) : null;
    if (!booking || booking.interviewerId !== user.id) return Refuse(404, 'That booking was not found.');
    if (booking.interviewDate < FindTodayDate()) return Refuse(409, 'That interview date has passed.');
    const trimmedReason = String(declineReason || '').trim();
    if (trimmedReason.length > BookingLimits.DECLINE_REASON_MAX_CHARACTERS) {
      return Refuse(400, 'Keep the reason to ' + BookingLimits.DECLINE_REASON_MAX_CHARACTERS + ' characters or fewer.');
    }
    const savedReason = newStatus === BookingStatuses.DECLINED && trimmedReason ? trimmedReason : null;
    if (!bookingStore.RespondToBooking(bookingId, user.id, newStatus, savedReason)) {
      return Refuse(409, 'That booking was already answered or cancelled.');
    }
    logger.LogInfo('Interview booking ' + bookingId + ' set to ' + newStatus + ' by user ' + user.id + '.');
    if (newStatus === BookingStatuses.ACCEPTED) TellCandidateTheDate(bookingId);
    return { ok: true, status: 200 };
  }

  // I record that the interviewer accepts.
  function AcceptBooking(user, bookingId) {
    return AnswerBooking(user, bookingId, BookingStatuses.ACCEPTED, null);
  }

  // I record that the interviewer declines, with an optional reason.
  function DeclineBooking(user, bookingId, declineReason) {
    return AnswerBooking(user, bookingId, BookingStatuses.DECLINED, declineReason);
  }

  // I list what HR can book now: each interviewer-run phase of a shortlisted application with no live booking.
  function ListBookablePhasesForHr(user) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    return { ok: true, status: 200, phases: bookingStore.ListBookablePhases().map(AddAnonymousLabel) };
  }

  // I list recent bookings for HR, including declines and their reasons.
  function ListBookingsForHr(user) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    return { ok: true, status: 200, bookings: bookingStore.ListBookingsForHr().map(AddAnonymousLabel) };
  }

  // I list the signed-in interviewer's own upcoming bookings, using only the neutral candidate label.
  function ListBookingsForInterviewer(user) {
    if (!CanRespondToInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const bookings = bookingStore.ListBookingsForInterviewer(user.id, FindTodayDate()).map(AddAnonymousLabel);
    return { ok: true, status: 200, bookings };
  }

  // I list the interviews the signed-in candidate may see. The interviewer's name is never included.
  function ListInterviewsForCandidate(user) {
    if (!CanViewOwnInterviews(user.role)) return Refuse(403, NoAccessMessage);
    return { ok: true, status: 200, interviews: bookingStore.ListBookingsForCandidate(user.id, FindTodayDate(), findHeldApplicationIds(user.id)) };
  }

  // I let a candidate accept their interview date, once. There is no reschedule.
  function AcceptInterviewAsCandidate(user, bookingId) {
    if (!CanViewOwnInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const booking = IsPositiveInteger(bookingId) ? bookingStore.FindBookingById(bookingId) : null;
    const parties = booking ? bookingStore.FindBookingParties(bookingId) : null;
    // A pending, declined, cancelled or someone else's booking looks like it does not exist.
    if (!booking || booking.status !== BookingStatuses.ACCEPTED || parties.candidateId !== user.id) return Refuse(404, 'That interview was not found.');
    if (booking.interviewDate < FindTodayDate()) return Refuse(409, 'That interview date has passed.');
    if (!bookingStore.AcceptBookingAsCandidate(bookingId, user.id)) return Refuse(409, 'You have already accepted this interview.');
    messageService.SendMessage({ userId: parties.bookedBy, subject: 'Candidate accepted an interview',
      body: AnonymousLabelPrefix + parties.applicationId + ' accepted the interview for ' + DescribeBookingForMessage(parties) + '.' });
    return { ok: true, status: 200 };
  }

  return { ListInterviewsForCandidate, AcceptInterviewAsCandidate, SuggestBooking, BookInterview, CancelBooking, AcceptBooking, DeclineBooking, ListBookablePhasesForHr, ListBookingsForHr, ListBookingsForInterviewer };
}

module.exports = { CreateInterviewBookingService };
