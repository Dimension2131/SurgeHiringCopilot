'use strict';

// I run interview scoring: the booked interviewer scores each criterion of their phase from 1 to 5 with a note,
// and HR can read what was saved. I decide who may score and when, which criteria a phase shows, and I refuse
// any score outside 1 to 5. I keep only the latest value for each criterion.
const { ScoreLimits, ScoringStates, ScoringStateMessages, ScoringMessages } = require('../config/InterviewScoringRules');
const { FindCriteriaForPhase } = require('../config/InterviewCriteriaSets');
const { BookingStatuses } = require('../config/InterviewBookingRules');
const { CanScoreInterviews, CanViewInterviewScores } = require('../config/InterviewPermissions');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { FormatCompanyDate } = require('../holidays/HolidayService');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');

// I say whether a value is a whole number above zero. I use it for every id that arrives from a browser.
function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

// I use one response shape for the expected failures.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function CreateInterviewScoreService({ scoreStore, vacancyStore, logger, getCurrentTime = () => new Date() }) {
  // I work out today's date in Sri Lanka.
  function FindTodayDate() {
    return FormatCompanyDate(getCurrentTime());
  }

  // I say whether scoring is open, too early, or closed. A booking must already be accepted before I am asked.
  function FindScoringState(context) {
    if (context.interviewDate > FindTodayDate()) return ScoringStates.NOT_YET;
    const isStillGoing = context.applicationStatus === ApplicationStatuses.SHORTLISTED && context.requestStatus === RequestStatuses.VACANCY_OPEN;
    return isStillGoing ? ScoringStates.OPEN : ScoringStates.CLOSED;
  }

  // I find the criteria this booking's phase scores from the criteria sets stored on the template phase. A phase
  // that is not run by an interviewer cannot be scored. A phase with no stored set, or whose sets are not in this
  // vacancy's rubric, is refused with "criteria not set".
  function FindPhaseCriteria(context) {
    if (context.interviewerKind !== InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL) return Refuse(409, ScoringMessages.NOT_INTERVIEWER_RUN);
    const found = FindCriteriaForPhase(vacancyStore.ListRubric(context.requestId), scoreStore.ListPhaseSets(context.templateId, context.phasePosition));
    if (!found.ok || found.criteria.length === 0) return Refuse(409, ScoringMessages.CRITERIA_NOT_SET);
    return { ok: true, criteria: found.criteria };
  }

  // I put each saved score next to its criterion, so the page gets one list with the five score descriptions.
  function MergeScores(criteria, savedScores) {
    return criteria.map((criterion) => {
      const saved = savedScores.find((row) => row.criterionId === criterion.id);
      return {
        criterionId: criterion.id,
        name: criterion.name,
        category: criterion.category,
        weight: criterion.weight,
        scoreDescriptions: criterion.scoreDescriptions,
        score: saved ? saved.score : null,
        note: saved && saved.note ? saved.note : '',
        updatedAt: saved ? saved.updatedAt : null,
      };
    });
  }

  // I describe a booking for the page with the neutral candidate label. Only HR gets the interviewer's name.
  function DescribeBooking(context) {
    return {
      bookingId: context.bookingId,
      label: AnonymousLabelPrefix + context.applicationId,
      jobTitle: context.jobTitle,
      phaseName: context.phaseName,
      interviewDate: context.interviewDate,
      startTime: context.startTime,
    };
  }

  // I find a booking that belongs to the signed-in interviewer and was accepted. Anything else looks like it
  // does not exist, so nobody can learn that another interviewer's booking is there.
  function FindOwnAcceptedBooking(user, bookingId) {
    const context = IsPositiveInteger(bookingId) ? scoreStore.FindScoringContext(bookingId) : null;
    if (!context || context.interviewerId !== user.id || context.bookingStatus !== BookingStatuses.ACCEPTED) return null;
    return context;
  }

  // I list the signed-in interviewer's accepted interviews whose date has arrived, with how many criteria are scored.
  function ListInterviewsToScore(user) {
    if (!CanScoreInterviews(user.role)) return Refuse(403, ScoringMessages.NO_ACCESS);
    const interviews = scoreStore.ListAcceptedBookingsUpTo(user.id, FindTodayDate()).map((context) => {
      const state = FindScoringState(context);
      return Object.assign(DescribeBooking(context), { scoredCount: context.scoredCount, state, stateMessage: ScoringStateMessages[state] });
    });
    return { ok: true, status: 200, interviews };
  }

  // I give the interviewer the scoring sheet for one of their interviews: the phase's criteria and what they saved.
  function GetScoringSheet(user, bookingId) {
    if (!CanScoreInterviews(user.role)) return Refuse(403, ScoringMessages.NO_ACCESS);
    const context = FindOwnAcceptedBooking(user, bookingId);
    if (!context) return Refuse(404, ScoringMessages.NOT_FOUND);
    const found = FindPhaseCriteria(context);
    if (!found.ok) return found;
    const state = FindScoringState(context);
    return {
      ok: true, status: 200, booking: DescribeBooking(context), state, stateMessage: ScoringStateMessages[state],
      scoreRange: { min: ScoreLimits.MIN_SCORE, max: ScoreLimits.MAX_SCORE, noteMaxCharacters: ScoreLimits.NOTE_MAX_CHARACTERS },
      criteria: MergeScores(found.criteria, scoreStore.ListScoresForBooking(bookingId)),
    };
  }

  // I check the score and the note and say which field is wrong. A score must be a whole number from 1 to 5.
  function FindScoreProblems(body) {
    const fields = {};
    const isWholeNumber = Number.isInteger(body.score);
    if (!isWholeNumber || body.score < ScoreLimits.MIN_SCORE || body.score > ScoreLimits.MAX_SCORE) {
      fields.score = 'Choose a score from ' + ScoreLimits.MIN_SCORE + ' to ' + ScoreLimits.MAX_SCORE + '.';
    }
    const hasNote = body.note !== undefined && body.note !== null;
    if (hasNote && typeof body.note !== 'string') fields.note = 'The note must be text.';
    else if (hasNote && body.note.trim().length > ScoreLimits.NOTE_MAX_CHARACTERS) {
      fields.note = 'Keep the note to ' + ScoreLimits.NOTE_MAX_CHARACTERS + ' characters or fewer.';
    }
    return fields;
  }

  // I save one criterion's score and note for the booked interviewer. I check everything and save in one unit,
  // so a booking cancelled a moment ago can never receive a score.
  function SaveCriterionScore(user, bookingId, criterionId, body) {
    if (!CanScoreInterviews(user.role)) return Refuse(403, ScoringMessages.NO_ACCESS);
    const input = body || {};
    const fields = FindScoreProblems(input);
    if (Object.keys(fields).length > 0) return Refuse(400, ScoringMessages.FIX_FIELDS, fields);

    return scoreStore.RunAsOneUnit(() => {
      const context = FindOwnAcceptedBooking(user, bookingId);
      if (!context) return Refuse(404, ScoringMessages.NOT_FOUND);
      const found = FindPhaseCriteria(context);
      if (!found.ok) return found;
      const state = FindScoringState(context);
      if (state !== ScoringStates.OPEN) return Refuse(409, ScoringStateMessages[state]);
      if (!found.criteria.some((criterion) => criterion.id === criterionId)) return Refuse(404, ScoringMessages.CRITERION_NOT_IN_PHASE);

      const trimmedNote = typeof input.note === 'string' ? input.note.trim() : '';
      const saved = scoreStore.SaveScore(bookingId, criterionId, input.score, trimmedNote || null);
      logger.LogInfo('Interview score saved for booking ' + bookingId + ', criterion ' + criterionId + ', by user ' + user.id + '.');
      return { ok: true, status: 200, saved: { criterionId, score: saved.score, note: saved.note || '', updatedAt: saved.updatedAt } };
    });
  }

  // I let HR read the scores saved for one booking, with the interviewer's name and when each score last changed.
  // The candidate's name is never included, and nothing here can be changed by HR.
  function GetScoresForHr(user, bookingId) {
    if (!CanViewInterviewScores(user.role)) return Refuse(403, ScoringMessages.NO_ACCESS);
    const context = IsPositiveInteger(bookingId) ? scoreStore.FindScoringContext(bookingId) : null;
    if (!context) return Refuse(404, ScoringMessages.NOT_FOUND);
    const found = FindPhaseCriteria(context);
    const booking = Object.assign(DescribeBooking(context), { interviewerName: context.interviewerName, bookingStatus: context.bookingStatus });
    if (!found.ok) return { ok: true, status: 200, booking, criteria: [], criteriaNote: found.error };
    const criteria = MergeScores(found.criteria, scoreStore.ListScoresForBooking(bookingId)).map((criterion) => ({
      criterionId: criterion.criterionId, name: criterion.name, category: criterion.category, weight: criterion.weight,
      score: criterion.score, note: criterion.note, updatedAt: criterion.updatedAt,
    }));
    return { ok: true, status: 200, booking, criteria, criteriaNote: '' };
  }

  return { ListInterviewsToScore, GetScoringSheet, SaveCriterionScore, GetScoresForHr };
}

module.exports = { CreateInterviewScoreService };
