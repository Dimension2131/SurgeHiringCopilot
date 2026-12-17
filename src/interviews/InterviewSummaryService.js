'use strict';

// I hold the rules of the AI interview summary that need no AI: who may ask and when, what the AI is allowed to see,
// and whether a stored summary still matches the scores.
const { createHash } = require('node:crypto');
const {
  SummaryStatuses, SummaryBranches, SummaryLimits, SummaryMessages, OutOfDateText, RemovedNameText, MemberLabelPrefix,
  CanManageInterviewSummaries,
} = require('../config/SummaryRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { FindCriteriaForPhase } = require('../config/InterviewCriteriaSets');
const { RemoveSensitiveText } = require('../ai/GeminiClient');

// I use one response shape for the expected failures.
function Refuse(status, error) {
  return { ok: false, status, error };
}

// I make a name safe to place inside a search pattern.
function EscapeForPattern(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// I remove the names I know, whole and part by part, because the general cleaner does not remove names. A nickname or
// a misspelt name can still get through.
function RemoveKnownNames(text, names) {
  const parts = names.filter(Boolean).flatMap((name) => [name.trim(), ...name.trim().split(/\s+/)])
    .filter((part) => part.length >= SummaryLimits.SHORTEST_NAME_PART_CHARACTERS)
    .sort((first, second) => second.length - first.length);
  return parts.reduce((cleaned, part) =>
    cleaned.replace(new RegExp('(?<![\\p{L}\\p{N}])' + EscapeForPattern(part) + '(?![\\p{L}\\p{N}])', 'giu'), RemovedNameText), text);
}

// I build the summary service. onDraftQueued wakes the AI worker after a draft has been queued.
function CreateInterviewSummaryService({ summaryStore, progressService, scoreStore, vacancyStore, onDraftQueued = () => {}, operationProgressService = null, logger = null }) {
  // I check the application only: it must exist, be shortlisted and belong to a vacancy that is still open. I do not
  // look at who is asking, because the worker uses me too.
  function CheckApplicationState(applicationId) {
    const context = Number.isInteger(applicationId) ? summaryStore.FindSummaryContext(applicationId) : undefined;
    if (!context) return Refuse(404, SummaryMessages.NOT_FOUND);
    if (context.applicationStatus !== ApplicationStatuses.SHORTLISTED) return Refuse(409, SummaryMessages.NOT_SHORTLISTED);
    if (context.requestStatus !== RequestStatuses.VACANCY_OPEN) return Refuse(409, SummaryMessages.VACANCY_NOT_OPEN);
    return { ok: true, status: 200, context };
  }

  // I check one phase of that application: it must be a scored panel phase, and every seat must be filled and scored.
  function CheckPhaseState(context, phasePosition) {
    const phases = summaryStore.ListTemplatePhases(context.templateId);
    const phase = phases.find((row) => row.position === phasePosition);
    if (!phase || phase.interviewerKind !== InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL) return Refuse(404, SummaryMessages.UNKNOWN_PHASE);
    // A finished scored phase means no empty seat, everyone accepted and every criterion scored. That also covers the
    // panel reveal rule, and it stops a single interviewer's half-scored sheet, which the reveal rule alone lets through.
    const unfinished = progressService.FindUnfinishedPhases(context.applicationId);
    if (unfinished.some((row) => row.position === phasePosition)) return Refuse(409, SummaryMessages.NOT_REVEALED);
    return { ok: true, status: 200, phase, unfinished };
  }

  // I check the person, the application, the phase and that every seat is filled and scored.
  function CheckSummaryAllowed(user, applicationId, phasePosition) {
    if (!CanManageInterviewSummaries(user.role)) return Refuse(403, SummaryMessages.NO_ACCESS);
    const application = CheckApplicationState(applicationId);
    if (!application.ok) return application;
    const phaseState = CheckPhaseState(application.context, phasePosition);
    if (!phaseState.ok) return phaseState;
    return { ok: true, status: 200, context: application.context, phase: phaseState.phase, unfinished: phaseState.unfinished };
  }

  // I collect each member's scores and notes for one phase, in booking order.
  function ListMemberScores(context, phasePosition) {
    const found = FindCriteriaForPhase(vacancyStore.ListRubric(context.requestId), scoreStore.ListPhaseSets(context.templateId, phasePosition));
    return summaryStore.ListPhaseMembers(context.applicationId, phasePosition).map((member) => {
      const saved = scoreStore.ListScoresForBooking(member.bookingId);
      const criteria = found.criteria.map((criterion) => {
        const row = saved.find((score) => score.criterionId === criterion.id);
        return { criterionId: criterion.id, name: criterion.name, score: row.score, note: row.note || '' };
      });
      return { bookingId: member.bookingId, interviewerName: member.interviewerName, criteria };
    });
  }

  // I build the only thing the AI is given: the phase name, and numbered members with their scores and cleaned notes.
  function BuildSummaryInput(context, phase, members) {
    const names = [context.candidateName, ...members.map((member) => member.interviewerName)];
    const applicationNumber = /\b(application|candidate)\s*#\s*\d+/gi;
    return {
      phaseName: phase.name,
      members: members.map((member, index) => ({
        label: MemberLabelPrefix + (index + 1),
        criteria: member.criteria.map(({ name, score, note }) => ({
          name, score, note: RemoveKnownNames(RemoveSensitiveText(note.replace(applicationNumber, '$1')), names),
        })),
      })),
    };
  }

  // I hash the stored scores, notes and members, so any change to them marks the summary as out of date.
  function CalculateInputFingerprint(members) {
    const facts = members.map((member) => [member.bookingId, member.criteria.map((criterion) => [criterion.criterionId, criterion.score, criterion.note])]);
    return createHash('sha256').update(JSON.stringify(facts)).digest('hex');
  }

  // I queue a summary. Replacing an existing one needs a clear yes.
  function QueueSummary(user, applicationId, phasePosition, options = {}) {
    const allowed = CheckSummaryAllowed(user, applicationId, phasePosition);
    if (!allowed.ok) return allowed;
    const existing = summaryStore.FindSummary(applicationId, phasePosition);
    const isDrafting = existing && (existing.status === SummaryStatuses.QUEUED || existing.status === SummaryStatuses.RUNNING);
    if (isDrafting) return Refuse(409, SummaryMessages.ALREADY_DRAFTING);
    // A failed draft left nothing to lose, so only a finished draft needs the clear yes.
    if (existing && existing.status === SummaryStatuses.DRAFTED && options.replaceExisting !== true) return Refuse(409, SummaryMessages.CONFIRM_REPLACE);
    const fingerprint = CalculateInputFingerprint(ListMemberScores(allowed.context, phasePosition));
    if (!summaryStore.QueueDraft(applicationId, phasePosition, fingerprint, user.id)) return Refuse(409, SummaryMessages.ALREADY_DRAFTING);
    const queuedSummary = summaryStore.FindSummary(applicationId, phasePosition);
    try {
      if (operationProgressService && queuedSummary) operationProgressService.Create({ operationType: 'INTERVIEW_SUMMARY', subjectType: 'SUMMARY_JOB', subjectId: queuedSummary.id, ownerId: user.id });
    } catch (error) {
      if (logger && typeof logger.LogWarn === 'function') logger.LogWarn('Interview-summary progress could not be created: ' + error.name);
    }
    onDraftQueued();
    return { ok: true, status: 202 };
  }

  // I describe one phase that is ready: its stored summary, whether it is out of date, and the scores beside it.
  function DescribePhase(context, phase) {
    const summary = summaryStore.FindSummary(context.applicationId, phase.position);
    const members = ListMemberScores(context, phase.position);
    const isOutOfDate = Boolean(summary) && summary.inputFingerprint !== CalculateInputFingerprint(members);
    return {
      ok: true, status: 200, phasePosition: phase.position, phaseName: phase.name, isRevealed: true, state: summary ? summary.status : null,
      summaryText: summary ? summary.summaryText : null, suggestedBranch: summary ? summary.suggestedBranch : null,
      reason: summary ? summary.reason : null, isOutOfDate, outOfDateText: isOutOfDate ? OutOfDateText : '', members,
    };
  }

  // I describe the summary of one phase for HR, with the scores it sits beside.
  function DescribeSummaryForHr(user, applicationId, phasePosition) {
    const allowed = CheckSummaryAllowed(user, applicationId, phasePosition);
    if (!allowed.ok) return allowed;
    return DescribePhase(allowed.context, allowed.phase);
  }

  // I describe every scored panel phase of one application for HR: a phase that is revealed comes with its summary
  // state and scores, and a phase that is not yet revealed comes as its name alone, so the page can say so calmly.
  function DescribeSummariesForHr(user, applicationId) {
    if (!CanManageInterviewSummaries(user.role)) return Refuse(403, SummaryMessages.NO_ACCESS);
    const application = CheckApplicationState(applicationId);
    if (!application.ok) return application;
    const context = application.context;
    const phases = summaryStore.ListTemplatePhases(context.templateId)
      .filter((phase) => phase.interviewerKind === InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL)
      .map((phase) => (CheckPhaseState(context, phase.position).ok
        ? DescribePhase(context, phase)
        : { phasePosition: phase.position, phaseName: phase.name, isRevealed: false }));
    return { ok: true, status: 200, phases };
  }

  // I give the worker what it needs to draft one summary: the AI input, the next steps that fit the phases left, and the
  // fingerprint of the very scores the input was built from, so a score changed while the AI writes shows as out of date.
  function PrepareDraft(applicationId, phasePosition) {
    const application = CheckApplicationState(applicationId);
    if (!application.ok) return application;
    const phaseState = CheckPhaseState(application.context, phasePosition);
    if (!phaseState.ok) return phaseState;
    const members = ListMemberScores(application.context, phasePosition);
    const possibleBranches = Object.values(SummaryBranches).filter((branch) => CheckSuggestedBranchIsPossible(applicationId, phasePosition, branch));
    return { ok: true, status: 200, input: BuildSummaryInput(application.context, phaseState.phase, members), possibleBranches, inputFingerprint: CalculateInputFingerprint(members) };
  }

  // I say whether a suggested next step fits the phases that are left.
  function CheckSuggestedBranchIsPossible(applicationId, phasePosition, branch) {
    const unfinished = progressService.FindUnfinishedPhases(applicationId);
    if (!unfinished) return false;
    const hasLaterPhase = unfinished.some((phase) => phase.position > phasePosition);
    if (branch === SummaryBranches.MORE_PHASES) return hasLaterPhase;
    if (branch === SummaryBranches.ALL_PHASES_FINISHED) return !hasLaterPhase;
    return branch === SummaryBranches.RECOMMEND_REJECT;
  }

  return {
    CheckSummaryAllowed, ListMemberScores, BuildSummaryInput, CalculateInputFingerprint, QueueSummary, DescribeSummaryForHr,
    DescribeSummariesForHr, PrepareDraft, CheckSuggestedBranchIsPossible,
  };
}

module.exports = { CreateInterviewSummaryService, RemoveKnownNames };
