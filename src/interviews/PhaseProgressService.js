'use strict';

// I say, for one application, which phases of its interview template are finished, and I let HR and the Project Lead
// mark the unscored phases completed. A phase run by an interviewer is finished when its booking was accepted and every
// criterion has a score. The HR chat and the Project Lead's final conversation have no scores, so they are finished
// when the right person marks them completed. The decision gate and the booking order both ask me, so the rule
// lives in one place.
const { PhaseStates, CompletingRoles, PhaseStateReasons, PhaseProgressMessages } = require('../config/PhaseProgressRules');
const { CanCompleteInterviewPhases } = require('../config/InterviewPermissions');
const { FindCriteriaForPhase } = require('../config/InterviewCriteriaSets');
const { BookingStatuses } = require('../config/InterviewBookingRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { Roles } = require('../config/Roles');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');

// I say whether a value is a whole number above zero. I use it for every id that arrives from a browser.
function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

// I use one response shape for the expected failures.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

// I turn a list of unfinished phases into one sentence part, like "HR chat (not marked completed), Final interview (not booked yet)".
function DescribeUnfinishedPhases(phases) {
  return phases.map((phase) => phase.name + ' (' + PhaseStateReasons[phase.state] + ')').join(', ');
}

function CreatePhaseProgressService({ progressStore, scoreStore, vacancyStore, logger }) {
  // I say whether every criterion of an accepted interviewer-run phase has a score. A phase with no stored criteria
  // sets, or whose sets are missing from the vacancy rubric, can never be scored, and I say so separately.
  function FindScoringState(context, phase, booking, rubric) {
    const found = FindCriteriaForPhase(rubric, scoreStore.ListPhaseSets(context.templateId, phase.position));
    if (!found.ok || found.criteria.length === 0) return PhaseStates.CRITERIA_NOT_SET;
    const savedCriterionIds = scoreStore.ListScoresForBooking(booking.bookingId).map((row) => row.criterionId);
    return found.criteria.every((criterion) => savedCriterionIds.includes(criterion.id)) ? PhaseStates.DONE : PhaseStates.NOT_SCORED;
  }

  // I work out the state of one interviewer-run phase from the live bookings of its panel. The phase is finished only
  // when no seat is empty, every member accepted, and every member scored every criterion. An empty seat comes from a
  // decline that HR has not yet replaced or removed.
  function FindInterviewerPhaseState(context, phase, liveBookings, rubric) {
    const members = liveBookings.filter((row) => row.phasePosition === phase.position);
    if (members.length === 0) return PhaseStates.NOT_BOOKED;
    if (members.length < members[0].panelSize) return PhaseStates.PANEL_INCOMPLETE;
    if (members.some((member) => member.status !== BookingStatuses.ACCEPTED)) return PhaseStates.NOT_ACCEPTED;
    return members.map((member) => FindScoringState(context, phase, member, rubric)).find((state) => state !== PhaseStates.DONE) || PhaseStates.DONE;
  }

  // I give every template phase of an application a state, in template order.
  function DescribePhases(context) {
    const liveBookings = progressStore.ListLiveBookings(context.applicationId);
    const completedPositions = progressStore.ListCompletions(context.applicationId).map((row) => row.phasePosition);
    const rubric = vacancyStore.ListRubric(context.requestId);
    return progressStore.ListTemplatePhases(context.templateId).map((phase) => {
      const isScored = phase.interviewerKind === InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL;
      let state;
      if (isScored) state = FindInterviewerPhaseState(context, phase, liveBookings, rubric);
      else state = completedPositions.includes(phase.position) ? PhaseStates.DONE : PhaseStates.NOT_COMPLETED;
      return { position: phase.position, name: phase.name, interviewerKind: phase.interviewerKind, isScored, state };
    });
  }

  // I list the phases of an application that are not finished, optionally only those before a given position.
  // An application I cannot find has none, so I return null for it and the caller says "not found".
  function FindUnfinishedPhases(applicationId, beforePosition) {
    const context = IsPositiveInteger(applicationId) ? progressStore.FindProgressContext(applicationId) : null;
    if (!context) return null;
    return DescribePhases(context).filter((phase) => phase.state !== PhaseStates.DONE && (beforePosition === undefined || phase.position < beforePosition));
  }

  // I say whether this person may mark this kind of phase completed.
  function CanCompleteKind(user, context, phase) {
    const requiredRole = CompletingRoles[phase.interviewerKind];
    if (!requiredRole || user.role !== requiredRole) return false;
    return requiredRole !== Roles.PROJECT_LEADER || context.hiringManagerId === user.id;
  }

  // I list the unscored phases this person can complete right now: for each shortlisted application, the first
  // unfinished phase, if it is theirs. HR sees every application; a Project Lead sees the requisitions that name them.
  function ListPhasesToComplete(user) {
    if (!CanCompleteInterviewPhases(user.role)) return Refuse(403, PhaseProgressMessages.NO_ACCESS);
    const managerFilter = user.role === Roles.PROJECT_LEADER ? user.id : null;
    const phases = [];
    progressStore.ListShortlistedApplications(managerFilter).forEach((row) => {
      const context = progressStore.FindProgressContext(row.applicationId);
      const firstUnfinished = DescribePhases(context).find((phase) => phase.state !== PhaseStates.DONE);
      if (firstUnfinished && !firstUnfinished.isScored && CanCompleteKind(user, context, firstUnfinished)) {
        phases.push({ applicationId: row.applicationId, label: AnonymousLabelPrefix + row.applicationId, jobTitle: row.jobTitle,
          phasePosition: firstUnfinished.position, phaseName: firstUnfinished.name });
      }
    });
    return { ok: true, status: 200, phases };
  }

  // I check the two ids in a request to mark a phase completed.
  function FindIdProblems(body) {
    const fields = {};
    if (!IsPositiveInteger(body.applicationId)) fields.applicationId = PhaseProgressMessages.CHOOSE_APPLICATION;
    if (!IsPositiveInteger(body.phasePosition)) fields.phasePosition = PhaseProgressMessages.CHOOSE_PHASE;
    return fields;
  }

  // I mark one unscored phase completed. I check the person, the phase, the application's stage and the earlier
  // phases, and save, all in one unit, so two clicks cannot make two records. Someone who may not see the application
  // gets "not found", so nobody learns that another requisition's application exists.
  function MarkPhaseCompleted(user, body) {
    if (!CanCompleteInterviewPhases(user.role)) return Refuse(403, PhaseProgressMessages.NO_ACCESS);
    const input = body || {};
    const fields = FindIdProblems(input);
    if (Object.keys(fields).length > 0) return Refuse(400, PhaseProgressMessages.FIX_FIELDS, fields);

    return progressStore.RunAsOneUnit(() => {
      const context = progressStore.FindProgressContext(input.applicationId);
      const phase = context ? progressStore.ListTemplatePhases(context.templateId).find((row) => row.position === input.phasePosition) : null;
      if (!context || !phase) return Refuse(404, PhaseProgressMessages.NOT_FOUND);
      if (phase.interviewerKind === InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL) return Refuse(409, PhaseProgressMessages.NOT_UNSCORED);
      if (!CanCompleteKind(user, context, phase)) return Refuse(404, PhaseProgressMessages.NOT_FOUND);
      if (context.applicationStatus !== ApplicationStatuses.SHORTLISTED || context.requestStatus !== RequestStatuses.VACANCY_OPEN) {
        return Refuse(409, PhaseProgressMessages.NOT_OPEN);
      }
      const earlierUnfinished = DescribePhases(context).filter((row) => row.position < phase.position && row.state !== PhaseStates.DONE);
      if (earlierUnfinished.length > 0) return Refuse(409, PhaseProgressMessages.EARLIER_PREFIX + DescribeUnfinishedPhases(earlierUnfinished) + '.');
      if (!progressStore.InsertCompletion(context.applicationId, phase.position, user.id)) return Refuse(409, PhaseProgressMessages.ALREADY_COMPLETED);
      logger.LogInfo('Phase ' + phase.position + ' of application ' + context.applicationId + ' marked completed by user ' + user.id + '.');
      return { ok: true, status: 200 };
    });
  }

  return { FindUnfinishedPhases, ListPhasesToComplete, MarkPhaseCompleted };
}

module.exports = { CreatePhaseProgressService, DescribeUnfinishedPhases };
