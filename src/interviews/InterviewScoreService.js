'use strict';

const { ScoreLimits, ScoringStates, ScoringStateMessages, ScoringMessages } = require('../config/InterviewScoringRules');
const { FindCriteriaForPhase } = require('../config/InterviewCriteriaSets');
const { BookingStatuses } = require('../config/InterviewBookingRules');
const { CanScoreInterviews, CanViewInterviewScores } = require('../config/InterviewPermissions');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { FormatCompanyDate } = require('../holidays/HolidayService');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');

function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function CreateInterviewScoreService({ scoreStore, vacancyStore, logger, getCurrentTime = () => new Date() }) {
  function FindTodayDate() {
    return FormatCompanyDate(getCurrentTime());
  }

  function FindScoringState(context) {
    if (context.interviewDate > FindTodayDate()) return ScoringStates.NOT_YET;
    const isStillGoing = context.applicationStatus === ApplicationStatuses.SHORTLISTED && context.requestStatus === RequestStatuses.VACANCY_OPEN;
    return isStillGoing ? ScoringStates.OPEN : ScoringStates.CLOSED;
  }

  function FindPhaseCriteria(context) {
    if (context.interviewerKind !== InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL) return Refuse(409, ScoringMessages.NOT_INTERVIEWER_RUN);
    const found = FindCriteriaForPhase(vacancyStore.ListRubric(context.requestId), scoreStore.ListPhaseSets(context.templateId, context.phasePosition));
    if (!found.ok || found.criteria.length === 0) return Refuse(409, ScoringMessages.CRITERIA_NOT_SET);
    return { ok: true, criteria: found.criteria };
  }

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

  function FindOwnAcceptedBooking(user, bookingId) {
    const context = IsPositiveInteger(bookingId) ? scoreStore.FindScoringContext(bookingId) : null;
    if (!context || context.interviewerId !== user.id || context.bookingStatus !== BookingStatuses.ACCEPTED) return null;
    return context;
  }

  function ListInterviewsToScore(user) {
    if (!CanScoreInterviews(user.role)) return Refuse(403, ScoringMessages.NO_ACCESS);
    const interviews = scoreStore.ListAcceptedBookingsUpTo(user.id, FindTodayDate()).map((context) => {
      const state = FindScoringState(context);
      return Object.assign(DescribeBooking(context), { scoredCount: context.scoredCount, state, stateMessage: ScoringStateMessages[state] });
    });
    return { ok: true, status: 200, interviews };
  }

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
