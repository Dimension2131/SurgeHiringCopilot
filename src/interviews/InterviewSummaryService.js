'use strict';

const { createHash } = require('node:crypto');
const {
  SummaryStatuses, SummaryBranches, SummaryLimits, SummaryMessages, OutOfDateText, RemovedNameText, MemberLabelPrefix,
  CanManageInterviewSummaries,
} = require('../config/SummaryRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { FindCriteriaForPhase } = require('../config/InterviewCriteriaSets');
const { RemoveSensitiveText } = require('../ai/GeminiClient');

function Refuse(status, error) {
  return { ok: false, status, error };
}

function EscapeForPattern(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function RemoveKnownNames(text, names) {
  const parts = names.filter(Boolean).flatMap((name) => [name.trim(), ...name.trim().split(/\s+/)])
    .filter((part) => part.length >= SummaryLimits.SHORTEST_NAME_PART_CHARACTERS)
    .sort((first, second) => second.length - first.length);
  return parts.reduce((cleaned, part) =>
    cleaned.replace(new RegExp('(?<![\\p{L}\\p{N}])' + EscapeForPattern(part) + '(?![\\p{L}\\p{N}])', 'giu'), RemovedNameText), text);
}

function CreateInterviewSummaryService({ summaryStore, progressService, scoreStore, vacancyStore, onDraftQueued = () => {}, operationProgressService = null, logger = null }) {
  function CheckApplicationState(applicationId) {
    const context = Number.isInteger(applicationId) ? summaryStore.FindSummaryContext(applicationId) : undefined;
    if (!context) return Refuse(404, SummaryMessages.NOT_FOUND);
    if (context.applicationStatus !== ApplicationStatuses.SHORTLISTED) return Refuse(409, SummaryMessages.NOT_SHORTLISTED);
    if (context.requestStatus !== RequestStatuses.VACANCY_OPEN) return Refuse(409, SummaryMessages.VACANCY_NOT_OPEN);
    return { ok: true, status: 200, context };
  }

  function CheckPhaseState(context, phasePosition) {
    const phases = summaryStore.ListTemplatePhases(context.templateId);
    const phase = phases.find((row) => row.position === phasePosition);
    if (!phase || phase.interviewerKind !== InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL) return Refuse(404, SummaryMessages.UNKNOWN_PHASE);
    const unfinished = progressService.FindUnfinishedPhases(context.applicationId);
    if (unfinished.some((row) => row.position === phasePosition)) return Refuse(409, SummaryMessages.NOT_REVEALED);
    return { ok: true, status: 200, phase, unfinished };
  }

  function CheckSummaryAllowed(user, applicationId, phasePosition) {
    if (!CanManageInterviewSummaries(user.role)) return Refuse(403, SummaryMessages.NO_ACCESS);
    const application = CheckApplicationState(applicationId);
    if (!application.ok) return application;
    const phaseState = CheckPhaseState(application.context, phasePosition);
    if (!phaseState.ok) return phaseState;
    return { ok: true, status: 200, context: application.context, phase: phaseState.phase, unfinished: phaseState.unfinished };
  }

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

  function CalculateInputFingerprint(members) {
    const facts = members.map((member) => [member.bookingId, member.criteria.map((criterion) => [criterion.criterionId, criterion.score, criterion.note])]);
    return createHash('sha256').update(JSON.stringify(facts)).digest('hex');
  }

  function QueueSummary(user, applicationId, phasePosition, options = {}) {
    const allowed = CheckSummaryAllowed(user, applicationId, phasePosition);
    if (!allowed.ok) return allowed;
    const existing = summaryStore.FindSummary(applicationId, phasePosition);
    const isDrafting = existing && (existing.status === SummaryStatuses.QUEUED || existing.status === SummaryStatuses.RUNNING);
    if (isDrafting) return Refuse(409, SummaryMessages.ALREADY_DRAFTING);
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

  function DescribeSummaryForHr(user, applicationId, phasePosition) {
    const allowed = CheckSummaryAllowed(user, applicationId, phasePosition);
    if (!allowed.ok) return allowed;
    return DescribePhase(allowed.context, allowed.phase);
  }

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

  function PrepareDraft(applicationId, phasePosition) {
    const application = CheckApplicationState(applicationId);
    if (!application.ok) return application;
    const phaseState = CheckPhaseState(application.context, phasePosition);
    if (!phaseState.ok) return phaseState;
    const members = ListMemberScores(application.context, phasePosition);
    const possibleBranches = Object.values(SummaryBranches).filter((branch) => CheckSuggestedBranchIsPossible(applicationId, phasePosition, branch));
    return { ok: true, status: 200, input: BuildSummaryInput(application.context, phaseState.phase, members), possibleBranches, inputFingerprint: CalculateInputFingerprint(members) };
  }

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
