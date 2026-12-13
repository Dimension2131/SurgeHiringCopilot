'use strict';

// I let the assigned hiring manager read the interview scores for one candidate and record one final decision,
// hire or no hire. I decide who may do it and when, I work out the weighted totals from the rubric weights (no AI
// figure), and I refuse a decision while any accepted interview is not fully scored. I never reveal a name.
// Until HR sends the outcome message the manager may withdraw the decision; after that nobody can. Every decision
// also queues an outcome draft for HR (Phase 13b).
const { FinalDecisions, StageAfterDecision, DecisionLimits, DecisionMessages } = require('../config/HiringDecisionRules');
const { FindRubricScopeForPhase, ScoreLimits } = require('../config/InterviewScoringRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');
const { CanDecideRejections } = require('../applications/RejectionService');

// I say whether a value is a whole number above zero. I use it for every id that arrives from a browser.
function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

// I use one response shape for the expected failures.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

// I work out one phase's weighted average on the 1 to 5 scale: each score times its weight, divided by the total
// weight. I return null until every criterion has a score, so a half-scored phase never shows a number.
function CalculateWeightedAverage(criteria) {
  if (criteria.length === 0 || criteria.some((criterion) => criterion.score === null)) return null;
  const totalWeight = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  const weightedPoints = criteria.reduce((sum, criterion) => sum + criterion.weight * criterion.score, 0);
  const scale = Math.pow(10, DecisionLimits.AVERAGE_DECIMAL_PLACES);
  return Math.round((weightedPoints / totalWeight) * scale) / scale;
}

// I stand in for the outcome store in places that do not use outcome messages, so the older callers keep working.
const NoOutcomeStore = Object.freeze({ EnqueueDraft() {}, DeleteUnsentForApplication() {} });

function CreateHiringDecisionService({ decisionStore, scoreStore, vacancyStore, logger, outcomeStore = NoOutcomeStore, onOutcomeQueued = () => {} }) {
  // I find an application only for its assigned, active hiring manager. Anyone else gets "not found", so nobody
  // learns that another manager's application exists.
  function FindAssignedContext(user, applicationId) {
    const context = IsPositiveInteger(applicationId) ? decisionStore.FindDecisionContext(applicationId) : null;
    const isAssigned = context && context.hiringManagerId === user.id && context.hiringManagerIsActive === 1;
    return isAssigned ? context : null;
  }

  // I describe one accepted interview: who ran it, every criterion with its score and note, and the weighted
  // average once the phase is fully scored. A phase with no criteria mapping yet cannot be scored, and I say so.
  function DescribePhase(context, booking, rubric) {
    const rubricScope = FindRubricScopeForPhase(context.seniority, booking.phaseName);
    const phase = { bookingId: booking.bookingId, phaseName: booking.phaseName, interviewerName: booking.interviewerName,
      interviewDate: booking.interviewDate, criteria: [], criteriaNote: '', isFullyScored: false, weightedAverage: null };
    const phaseCriteria = rubricScope ? rubric.filter((row) => row.assessmentScope === rubricScope) : [];
    if (phaseCriteria.length === 0) {
      phase.criteriaNote = DecisionMessages.CRITERIA_NOT_SET;
      return phase;
    }
    const savedScores = scoreStore.ListScoresForBooking(booking.bookingId);
    phase.criteria = phaseCriteria.map((criterion) => {
      const saved = savedScores.find((row) => row.criterionId === criterion.id);
      return { criterionId: criterion.id, name: criterion.name, category: criterion.category, weight: criterion.weight,
        score: saved ? saved.score : null, note: saved && saved.note ? saved.note : '', updatedAt: saved ? saved.updatedAt : null };
    });
    phase.weightedAverage = CalculateWeightedAverage(phase.criteria);
    phase.isFullyScored = phase.weightedAverage !== null;
    return phase;
  }

  // I build the scores view and say whether a decision may be recorded. Only interviewer-run phases count: HR's
  // and the hiring manager's own phases are not scored. At least one such interview must exist, and every one must
  // be fully scored.
  function BuildSheet(context) {
    const rubric = vacancyStore.ListRubric(context.requestId);
    const phases = decisionStore.ListAcceptedBookingsForApplication(context.applicationId)
      .filter((booking) => booking.interviewerKind === InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL)
      .map((booking) => DescribePhase(context, booking, rubric));
    const unscoredPhases = phases.filter((phase) => !phase.isFullyScored);
    let blockedReason = '';
    if (phases.length === 0) blockedReason = DecisionMessages.NO_INTERVIEWS;
    else if (unscoredPhases.length > 0) {
      blockedReason = DecisionMessages.MISSING_PREFIX + unscoredPhases.map((phase) => phase.phaseName + (phase.criteriaNote ? ' (criteria not set)' : '')).join(', ') + '.';
    }
    return { phases, blockedReason };
  }

  // I say whether the application can still be decided: shortlisted, on an open vacancy, with no decision yet.
  function FindOpenProblem(context) {
    const existingDecision = decisionStore.FindDecision(context.applicationId);
    if (existingDecision && !existingDecision.undoneAt) return DecisionMessages.ALREADY_DECIDED;
    const isOpen = context.applicationStatus === ApplicationStatuses.SHORTLISTED && context.requestStatus === RequestStatuses.VACANCY_OPEN;
    return isOpen ? '' : DecisionMessages.NOT_OPEN;
  }

  // I list what is waiting for the signed-in manager, with the neutral label only.
  function ListApplicationsToDecide(user) {
    if (!CanDecideRejections(user.role)) return Refuse(403, DecisionMessages.NO_ACCESS);
    const applications = decisionStore.ListApplicationsWaitingForDecision(user.id)
      .map((row) => ({ applicationId: row.applicationId, label: AnonymousLabelPrefix + row.applicationId, jobTitle: row.jobTitle }));
    // These are decisions HR has not sent yet; the manager can still withdraw them.
    const decidedApplications = decisionStore.ListDecidedUnsent(user.id)
      .map((row) => ({ applicationId: row.applicationId, label: AnonymousLabelPrefix + row.applicationId, jobTitle: row.jobTitle, decision: row.decision }));
    return { ok: true, status: 200, applications, decidedApplications };
  }

  // I give the assigned manager the scores for one candidate, with the weighted totals and whether they may decide.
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

  // I check the choice and the note and say which field is wrong.
  function FindDecisionProblems(body) {
    const fields = {};
    if (!Object.values(FinalDecisions).includes(body.decision)) fields.decision = DecisionMessages.CHOOSE_DECISION;
    const hasNote = body.note !== undefined && body.note !== null;
    if (hasNote && typeof body.note !== 'string') fields.note = DecisionMessages.NOTE_NOT_TEXT;
    else if (hasNote && body.note.trim().length > DecisionLimits.NOTE_MAX_CHARACTERS) fields.note = DecisionMessages.NOTE_TOO_LONG;
    return fields;
  }

  // I keep the weighted totals the manager saw, so the record shows what the decision was based on.
  function MakeScoresSnapshot(phases) {
    return JSON.stringify(phases.map((phase) => ({ phaseName: phase.phaseName, interviewerName: phase.interviewerName,
      weightedAverage: phase.weightedAverage, criteria: phase.criteria.map((criterion) => ({ name: criterion.name, weight: criterion.weight, score: criterion.score })) })));
  }

  // I record the one final decision. I check everything and save in one unit, so a score changed or a vacancy
  // closed a moment ago cannot slip through, and a second click cannot record a second decision.
  function RecordFinalDecision(user, applicationId, body) {
    if (!CanDecideRejections(user.role)) return Refuse(403, DecisionMessages.NO_ACCESS);
    const input = body || {};
    const fields = FindDecisionProblems(input);
    if (Object.keys(fields).length > 0) return Refuse(400, DecisionMessages.FIX_FIELDS, fields);

    const result = decisionStore.RunAsOneUnit(() => {
      const context = FindAssignedContext(user, applicationId);
      if (!context) return Refuse(404, DecisionMessages.NOT_FOUND);
      const openProblem = FindOpenProblem(context);
      if (openProblem) return Refuse(409, openProblem);
      const sheet = BuildSheet(context);
      if (sheet.blockedReason) return Refuse(409, sheet.blockedReason);

      // A hire reserves one position. I count inside this unit, so two managers deciding at once cannot both take the last one.
      if (input.decision === FinalDecisions.HIRE && decisionStore.CountReservedHires(context.requestId) >= context.positions) {
        return Refuse(409, DecisionMessages.VACANCY_FULL);
      }
      const trimmedNote = typeof input.note === 'string' ? input.note.trim() : '';
      const newStage = StageAfterDecision[input.decision];
      const saved = decisionStore.SaveDecision(applicationId, user.id, input.decision, trimmedNote || null, MakeScoresSnapshot(sheet.phases), newStage);
      if (!saved.ok) return Refuse(409, DecisionMessages.NOT_OPEN);
      // The draft is queued in the same unit as the decision, so no decision can exist without a message waiting for HR.
      outcomeStore.EnqueueDraft(applicationId, input.decision);
      logger.LogInfo('Final decision ' + input.decision + ' recorded for application ' + applicationId + ' by user ' + user.id + '.');
      return { ok: true, status: 200, decision: input.decision, stage: newStage };
    });
    if (result.ok) onOutcomeQueued();
    return result;
  }

  // I let the assigned manager take a decision back, but only while HR has not sent the outcome. The application
  // returns to SHORTLISTED, so interviewers can score again and the manager can decide afresh. An unsent draft is
  // thrown away, and the decision row keeps who withdrew it and when.
  function WithdrawFinalDecision(user, applicationId) {
    if (!CanDecideRejections(user.role)) return Refuse(403, DecisionMessages.NO_ACCESS);
    return decisionStore.RunAsOneUnit(() => {
      const context = FindAssignedContext(user, applicationId);
      if (!context) return Refuse(404, DecisionMessages.NOT_FOUND);
      const decision = decisionStore.FindDecision(applicationId);
      if (!decision || decision.undoneAt) return Refuse(409, DecisionMessages.NOTHING_TO_WITHDRAW);
      if (decision.outcomeReleasedAt) return Refuse(409, DecisionMessages.ALREADY_SENT);
      // A closed vacancy cannot take an application back into the process.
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
