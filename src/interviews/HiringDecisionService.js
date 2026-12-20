'use strict';

const { FinalDecisions, StageAfterDecision, DecisionLimits, DecisionMessages } = require('../config/HiringDecisionRules');
const { ScoreLimits } = require('../config/InterviewScoringRules');
const { FindCriteriaForPhase } = require('../config/InterviewCriteriaSets');
const { PhaseProgressMessages } = require('../config/PhaseProgressRules');
const { DescribeUnfinishedPhases } = require('./PhaseProgressService');
const { RoundAverage, BuildPanelRow, GroupBookingsByPhase } = require('./PanelScoring');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');
const { CanDecideRejections } = require('../applications/RejectionService');

function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function CalculateWeightedAverage(criteria) {
  if (criteria.length === 0 || criteria.some((criterion) => criterion.score === null)) return null;
  const totalWeight = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  const weightedPoints = criteria.reduce((sum, criterion) => sum + criterion.weight * criterion.score, 0);
  return RoundAverage(weightedPoints / totalWeight);
}

const NoOutcomeStore = Object.freeze({ EnqueueDraft() {}, DeleteUnsentForApplication() {} });

function CreateHiringDecisionService({ decisionStore, progressService, scoreStore, vacancyStore, logger, outcomeStore = NoOutcomeStore, onOutcomeQueued = () => {}, operationProgressService = null }) {
  function FindAssignedContext(user, applicationId) {
    const context = IsPositiveInteger(applicationId) ? decisionStore.FindDecisionContext(applicationId) : null;
    const isAssigned = context && context.hiringManagerId === user.id && context.hiringManagerIsActive === 1;
    return isAssigned ? context : null;
  }

  function DescribeMember(booking, phaseCriteria) {
    const savedScores = scoreStore.ListScoresForBooking(booking.bookingId);
    const criteria = phaseCriteria.map((criterion) => {
      const saved = savedScores.find((row) => row.criterionId === criterion.id);
      return { criterionId: criterion.id, name: criterion.name, category: criterion.category, weight: criterion.weight,
        score: saved ? saved.score : null, note: saved && saved.note ? saved.note : '', updatedAt: saved ? saved.updatedAt : null };
    });
    return { bookingId: booking.bookingId, interviewerName: booking.interviewerName, interviewDate: booking.interviewDate,
      criteria, isFullyScored: CalculateWeightedAverage(criteria) !== null };
  }

  function DescribePhase(context, bookings, rubric) {
    const first = bookings[0];
    const found = FindCriteriaForPhase(rubric, scoreStore.ListPhaseSets(context.templateId, first.phasePosition));
    const phaseCriteria = found.ok ? found.criteria : [];
    return BuildPanelRow({
      phaseName: first.phaseName, phasePosition: first.phasePosition,
      panelSize: Math.max(...bookings.map((booking) => booking.panelSize)),
      criteriaNote: phaseCriteria.length === 0 ? DecisionMessages.CRITERIA_NOT_SET : '',
      members: bookings.map((booking) => DescribeMember(booking, phaseCriteria)),
    });
  }

  function BuildSheet(context) {
    const rubric = vacancyStore.ListRubric(context.requestId);
    const interviewerBookings = decisionStore.ListAcceptedBookingsForApplication(context.applicationId)
      .filter((booking) => booking.interviewerKind === InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL);
    const phases = GroupBookingsByPhase(interviewerBookings).map((bookings) => DescribePhase(context, bookings, rubric));
    const unfinishedPhases = progressService.FindUnfinishedPhases(context.applicationId) || [];
    const unfinishedScored = unfinishedPhases.filter((phase) => phase.isScored);
    const unfinishedUnscored = unfinishedPhases.filter((phase) => !phase.isScored);
    let blockedReason = '';
    if (phases.length === 0) blockedReason = DecisionMessages.NO_INTERVIEWS;
    else if (unfinishedScored.length > 0) blockedReason = DecisionMessages.MISSING_PREFIX + DescribeUnfinishedPhases(unfinishedScored) + '.';
    else if (unfinishedUnscored.length > 0) blockedReason = PhaseProgressMessages.DECISION_PREFIX + DescribeUnfinishedPhases(unfinishedUnscored) + '.';
    return { phases, blockedReason };
  }

  function FindOpenProblem(context) {
    const existingDecision = decisionStore.FindDecision(context.applicationId);
    if (existingDecision && !existingDecision.undoneAt) return DecisionMessages.ALREADY_DECIDED;
    const isOpen = context.applicationStatus === ApplicationStatuses.SHORTLISTED && context.requestStatus === RequestStatuses.VACANCY_OPEN;
    return isOpen ? '' : DecisionMessages.NOT_OPEN;
  }

  function ListApplicationsToDecide(user) {
    if (!CanDecideRejections(user.role)) return Refuse(403, DecisionMessages.NO_ACCESS);
    const applications = decisionStore.ListApplicationsWaitingForDecision(user.id)
      .map((row) => ({ applicationId: row.applicationId, label: AnonymousLabelPrefix + row.applicationId, jobTitle: row.jobTitle }));
    const decidedApplications = decisionStore.ListDecidedUnsent(user.id)
      .map((row) => ({ applicationId: row.applicationId, label: AnonymousLabelPrefix + row.applicationId, jobTitle: row.jobTitle, decision: row.decision }));
    return { ok: true, status: 200, applications, decidedApplications };
  }

  function GetDecisionSheet(user, applicationId) {
    if (!CanDecideRejections(user.role)) return Refuse(403, DecisionMessages.NO_ACCESS);
    const context = FindAssignedContext(user, applicationId);
    if (!context) return Refuse(404, DecisionMessages.NOT_FOUND);
    const sheet = BuildSheet(context);
    const openProblem = FindOpenProblem(context);
    const blockedReason = openProblem || sheet.blockedReason;
    return {
      ok: true, status: 200,
      application: { applicationId: context.applicationId, label: AnonymousLabelPrefix + context.applicationId, jobTitle: context.jobTitle },
      scoreRange: { min: ScoreLimits.MIN_SCORE, max: ScoreLimits.MAX_SCORE },
      weightedAverageNote: 'Calculated from the interviewers\' scores and the rubric weights. It is not an AI figure.',
      noteMaxCharacters: DecisionLimits.NOTE_MAX_CHARACTERS,
      phases: sheet.phases, canDecide: blockedReason === '', blockedReason,
    };
  }

  function FindDecisionProblems(body) {
    const fields = {};
    if (!Object.values(FinalDecisions).includes(body.decision)) fields.decision = DecisionMessages.CHOOSE_DECISION;
    const hasNote = body.note !== undefined && body.note !== null;
    if (hasNote && typeof body.note !== 'string') fields.note = DecisionMessages.NOTE_NOT_TEXT;
    else if (hasNote && body.note.trim().length > DecisionLimits.NOTE_MAX_CHARACTERS) fields.note = DecisionMessages.NOTE_TOO_LONG;
    return fields;
  }

  function MakeScoresSnapshot(phases) {
    return JSON.stringify(phases.map((phase) => ({ phaseName: phase.phaseName, panelSize: phase.panelSize, weightedAverage: phase.weightedAverage,
      criteria: phase.criteria.map((criterion) => ({ name: criterion.name, weight: criterion.weight, averageScore: criterion.averageScore })),
      members: phase.members.map((member) => ({ interviewerName: member.interviewerName,
        criteria: member.criteria.map((criterion) => ({ name: criterion.name, weight: criterion.weight, score: criterion.score })) })) })));
  }

  function RecordFinalDecision(user, applicationId, body) {
    if (!CanDecideRejections(user.role)) return Refuse(403, DecisionMessages.NO_ACCESS);
    const input = body || {};
    const fields = FindDecisionProblems(input);
    if (Object.keys(fields).length > 0) return Refuse(400, DecisionMessages.FIX_FIELDS, fields);

    let outcomeDraftId = null;
    const result = decisionStore.RunAsOneUnit(() => {
      const context = FindAssignedContext(user, applicationId);
      if (!context) return Refuse(404, DecisionMessages.NOT_FOUND);
      const openProblem = FindOpenProblem(context);
      if (openProblem) return Refuse(409, openProblem);
      const sheet = BuildSheet(context);
      if (sheet.blockedReason) return Refuse(409, sheet.blockedReason);

      if (input.decision === FinalDecisions.HIRE && decisionStore.CountReservedHires(context.requestId) >= context.positions) {
        return Refuse(409, DecisionMessages.VACANCY_FULL);
      }
      const trimmedNote = typeof input.note === 'string' ? input.note.trim() : '';
      const newStage = StageAfterDecision[input.decision];
      const saved = decisionStore.SaveDecision(applicationId, user.id, input.decision, trimmedNote || null, MakeScoresSnapshot(sheet.phases), newStage);
      if (!saved.ok) return Refuse(409, DecisionMessages.NOT_OPEN);
      outcomeDraftId = outcomeStore.EnqueueDraft(applicationId, input.decision, user.id);
      logger.LogInfo('Final decision ' + input.decision + ' recorded for application ' + applicationId + ' by user ' + user.id + '.');
      return { ok: true, status: 200, decision: input.decision, stage: newStage };
    });
    if (result.ok) {
      try {
        if (operationProgressService && Number.isInteger(outcomeDraftId)) operationProgressService.Create({ operationType: 'OUTCOME_DRAFT', subjectType: 'OUTCOME_JOB', subjectId: outcomeDraftId, ownerId: user.id });
      } catch (error) { if (logger && typeof logger.LogWarn === 'function') logger.LogWarn('Outcome-draft progress could not be created: ' + error.name); }
      onOutcomeQueued();
    }
    return result;
  }

  function WithdrawFinalDecision(user, applicationId) {
    if (!CanDecideRejections(user.role)) return Refuse(403, DecisionMessages.NO_ACCESS);
    return decisionStore.RunAsOneUnit(() => {
      const context = FindAssignedContext(user, applicationId);
      if (!context) return Refuse(404, DecisionMessages.NOT_FOUND);
      const decision = decisionStore.FindDecision(applicationId);
      if (!decision || decision.undoneAt) return Refuse(409, DecisionMessages.NOTHING_TO_WITHDRAW);
      if (decision.outcomeReleasedAt) return Refuse(409, DecisionMessages.ALREADY_SENT);
      if (context.requestStatus !== RequestStatuses.VACANCY_OPEN) return Refuse(409, DecisionMessages.NOT_OPEN);
      const withdrawn = decisionStore.WithdrawDecision(applicationId, user.id, StageAfterDecision[decision.decision]);
      if (!withdrawn.ok) return Refuse(409, DecisionMessages.ALREADY_SENT);
      outcomeStore.DeleteUnsentForApplication(applicationId);
      logger.LogInfo('Final decision for application ' + applicationId + ' was withdrawn by user ' + user.id + '.');
      return { ok: true, status: 200, stage: ApplicationStatuses.SHORTLISTED };
    });
  }

  return { ListApplicationsToDecide, GetDecisionSheet, RecordFinalDecision, WithdrawFinalDecision };
}

module.exports = { CreateHiringDecisionService, CalculateWeightedAverage };
