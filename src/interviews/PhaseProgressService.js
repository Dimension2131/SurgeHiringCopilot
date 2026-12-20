'use strict';

const { PhaseStates, CompletingRoles, PhaseStateReasons, PhaseProgressMessages } = require('../config/PhaseProgressRules');
const { CanCompleteInterviewPhases } = require('../config/InterviewPermissions');
const { FindCriteriaForPhase } = require('../config/InterviewCriteriaSets');
const { BookingStatuses } = require('../config/InterviewBookingRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { Roles } = require('../config/Roles');
const { FormatCompanyDate } = require('../holidays/HolidayService');
const { FindStartMoment } = require('../email/CalendarFile');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');

function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function DescribeUnfinishedPhases(phases) {
  return phases.map((phase) => phase.name + ' (' + PhaseStateReasons[phase.state] + ')').join(', ');
}

function CreatePhaseProgressService({ progressStore, scoreStore, vacancyStore, logger, interviewFeedbackEnabled = true, getCurrentTime = () => new Date() }) {
  function FindTodayDate() {
    return FormatCompanyDate(getCurrentTime());
  }

  function FindScoringState(context, phase, booking, rubric) {
    const found = FindCriteriaForPhase(rubric, scoreStore.ListPhaseSets(context.templateId, phase.position));
    if (!found.ok || found.criteria.length === 0) return PhaseStates.CRITERIA_NOT_SET;
    const savedCriterionIds = scoreStore.ListScoresForBooking(booking.bookingId).map((row) => row.criterionId);
    return found.criteria.every((criterion) => savedCriterionIds.includes(criterion.id)) ? PhaseStates.DONE : PhaseStates.NOT_SCORED;
  }

  function FindUnscoredInterviewerPhaseState(phase, liveBookings, completedPositions) {
    const members = liveBookings.filter((row) => row.phasePosition === phase.position);
    if (members.length === 0) return PhaseStates.NOT_BOOKED;
    if (members.length < members[0].panelSize) return PhaseStates.PANEL_INCOMPLETE;
    if (members.some((member) => member.status !== BookingStatuses.ACCEPTED)) return PhaseStates.NOT_ACCEPTED;
    if (completedPositions.includes(phase.position)) return PhaseStates.DONE;
    const today = FindTodayDate();
    // An HR chat can be confirmed as soon as its booked time is over; other phases keep waiting for the day to pass.
    const isOver = phase.interviewerKind === InterviewerKinds.HR_RECRUITER
      ? (member) => Boolean(member.interviewDate && member.startTime)
        && new Date(FindStartMoment(member.interviewDate, member.startTime).getTime() + (member.durationMinutes || 60) * 60000) <= getCurrentTime()
      : (member) => Boolean(member.interviewDate) && member.interviewDate < today;
    if (members.some((member) => !isOver(member))) return PhaseStates.INTERVIEW_NOT_YET;
    return PhaseStates.AWAITING_COMPLETION;
  }

  function FindInterviewerPhaseState(context, phase, liveBookings, completedPositions, rubric) {
    if (!interviewFeedbackEnabled) return FindUnscoredInterviewerPhaseState(phase, liveBookings, completedPositions);
    const members = liveBookings.filter((row) => row.phasePosition === phase.position);
    if (members.length === 0) return PhaseStates.NOT_BOOKED;
    if (members.length < members[0].panelSize) return PhaseStates.PANEL_INCOMPLETE;
    if (members.some((member) => member.status !== BookingStatuses.ACCEPTED)) return PhaseStates.NOT_ACCEPTED;
    return members.map((member) => FindScoringState(context, phase, member, rubric)).find((state) => state !== PhaseStates.DONE) || PhaseStates.DONE;
  }

  function DescribePhases(context) {
    const liveBookings = progressStore.ListLiveBookings(context.applicationId);
    const completedPositions = progressStore.ListCompletions(context.applicationId).map((row) => row.phasePosition);
    const rubric = interviewFeedbackEnabled ? vacancyStore.ListRubric(context.requestId) : null;
    return progressStore.ListTemplatePhases(context.templateId).map((phase) => {
      const isScored = phase.interviewerKind === InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL;
      // An HR chat is booked like an interview (with an HR recruiter) but is never scored.
      const isHrChat = phase.interviewerKind === InterviewerKinds.HR_RECRUITER;
      let state;
      if (isScored) state = FindInterviewerPhaseState(context, phase, liveBookings, completedPositions, rubric);
      // A chat already marked completed stays done, including chats completed before HR chats could be booked.
      else if (isHrChat) state = completedPositions.includes(phase.position) ? PhaseStates.DONE : FindUnscoredInterviewerPhaseState(phase, liveBookings, completedPositions);
      else state = completedPositions.includes(phase.position) ? PhaseStates.DONE : PhaseStates.NOT_COMPLETED;
      return { position: phase.position, name: phase.name, interviewerKind: phase.interviewerKind, isScored, isBooked: isScored || isHrChat, state };
    });
  }

  function FindUnfinishedPhases(applicationId, beforePosition) {
    const context = IsPositiveInteger(applicationId) ? progressStore.FindProgressContext(applicationId) : null;
    if (!context) return null;
    return DescribePhases(context).filter((phase) => phase.state !== PhaseStates.DONE && (beforePosition === undefined || phase.position < beforePosition));
  }

  function IsPhaseDone(applicationId, phasePosition) {
    const context = IsPositiveInteger(applicationId) ? progressStore.FindProgressContext(applicationId) : null;
    if (!context) return false;
    const found = DescribePhases(context).find((phase) => phase.position === phasePosition);
    return Boolean(found) && found.state === PhaseStates.DONE;
  }

  function CanCompleteKind(user, context, phase) {
    if (phase.interviewerKind === InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL) {
      return !interviewFeedbackEnabled && user.role === Roles.HR_RECRUITER;
    }
    const requiredRole = CompletingRoles[phase.interviewerKind];
    if (!requiredRole || user.role !== requiredRole) return false;
    return requiredRole !== Roles.PROJECT_LEADER || context.hiringManagerId === user.id;
  }

  function ListPhasesToComplete(user) {
    if (!CanCompleteInterviewPhases(user.role)) return Refuse(403, PhaseProgressMessages.NO_ACCESS);
    const managerFilter = user.role === Roles.PROJECT_LEADER ? user.id : null;
    const phases = [];
    progressStore.ListShortlistedApplications(managerFilter).forEach((row) => {
      const context = progressStore.FindProgressContext(row.applicationId);
      const firstUnfinished = DescribePhases(context).find((phase) => phase.state !== PhaseStates.DONE);
      if (!firstUnfinished || !CanCompleteKind(user, context, firstUnfinished)) return;
      if (firstUnfinished.isBooked && firstUnfinished.state !== PhaseStates.AWAITING_COMPLETION) return;
      // The screen asks HR to confirm, so it needs to say who held the phase and when.
      const held = firstUnfinished.isBooked
        ? progressStore.ListLiveBookings(row.applicationId).filter((booking) => booking.phasePosition === firstUnfinished.position) : [];
      phases.push({ applicationId: row.applicationId, label: AnonymousLabelPrefix + row.applicationId, jobTitle: row.jobTitle,
        phasePosition: firstUnfinished.position, phaseName: firstUnfinished.name, interviewerKind: firstUnfinished.interviewerKind,
        interviewDate: held.length ? held[0].interviewDate : null, startTime: held.length ? held[0].startTime : null,
        heldBy: held.map((booking) => booking.interviewerName).filter(Boolean) });
    });
    return { ok: true, status: 200, phases };
  }

  function FindIdProblems(body) {
    const fields = {};
    if (!IsPositiveInteger(body.applicationId)) fields.applicationId = PhaseProgressMessages.CHOOSE_APPLICATION;
    if (!IsPositiveInteger(body.phasePosition)) fields.phasePosition = PhaseProgressMessages.CHOOSE_PHASE;
    return fields;
  }

  function MarkPhaseCompleted(user, body) {
    if (!CanCompleteInterviewPhases(user.role)) return Refuse(403, PhaseProgressMessages.NO_ACCESS);
    const input = body || {};
    const fields = FindIdProblems(input);
    if (Object.keys(fields).length > 0) return Refuse(400, PhaseProgressMessages.FIX_FIELDS, fields);

    return progressStore.RunAsOneUnit(() => {
      const context = progressStore.FindProgressContext(input.applicationId);
      const phase = context ? progressStore.ListTemplatePhases(context.templateId).find((row) => row.position === input.phasePosition) : null;
      if (!context || !phase) return Refuse(404, PhaseProgressMessages.NOT_FOUND);
      const isInterviewerRun = phase.interviewerKind === InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL;
      const isHrChat = phase.interviewerKind === InterviewerKinds.HR_RECRUITER;
      if (isInterviewerRun && interviewFeedbackEnabled) return Refuse(409, PhaseProgressMessages.NOT_UNSCORED);
      if (!CanCompleteKind(user, context, phase)) return Refuse(404, PhaseProgressMessages.NOT_FOUND);
      if (context.applicationStatus !== ApplicationStatuses.SHORTLISTED || context.requestStatus !== RequestStatuses.VACANCY_OPEN) {
        return Refuse(409, PhaseProgressMessages.NOT_OPEN);
      }
      const described = DescribePhases(context);
      const currentPhase = described.find((row) => row.position === phase.position);
      if ((isInterviewerRun || isHrChat) && (!currentPhase || currentPhase.state !== PhaseStates.AWAITING_COMPLETION)) {
        if (currentPhase && currentPhase.state === PhaseStates.DONE) return Refuse(409, PhaseProgressMessages.ALREADY_COMPLETED);
        if (isHrChat && currentPhase && currentPhase.state === PhaseStates.INTERVIEW_NOT_YET) return Refuse(409, PhaseProgressMessages.HR_CHAT_NOT_YET);
        if (isHrChat) return Refuse(409, PhaseProgressMessages.HR_CHAT_NOT_BOOKED);
        return Refuse(409, PhaseProgressMessages.INTERVIEW_NOT_READY);
      }
      const earlierUnfinished = described.filter((row) => row.position < phase.position && row.state !== PhaseStates.DONE);
      if (earlierUnfinished.length > 0) return Refuse(409, PhaseProgressMessages.EARLIER_PREFIX + DescribeUnfinishedPhases(earlierUnfinished) + '.');
      if (!progressStore.InsertCompletion(context.applicationId, phase.position, user.id)) return Refuse(409, PhaseProgressMessages.ALREADY_COMPLETED);
      logger.LogInfo('Phase ' + phase.position + ' of application ' + context.applicationId + ' marked completed by user ' + user.id + '.');
      return { ok: true, status: 200 };
    });
  }

  return { FindUnfinishedPhases, IsPhaseDone, ListPhasesToComplete, MarkPhaseCompleted };
}

module.exports = { CreatePhaseProgressService, DescribeUnfinishedPhases };
