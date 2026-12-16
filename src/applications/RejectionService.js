'use strict';

const { Roles } = require('../config/Roles');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');

// These roles can be named as a requisition's hiring manager. The role alone decides nothing: the person must also
// be the one assigned to that requisition.
const DeciderRoles = Object.freeze([Roles.PROJECT_LEADER]);
const ReasonMaximumCharacters = 300;
const NoteMaximumCharacters = 300;
const MaximumBatchSize = 100;
const ChangedMessage = 'Something in your selection has changed, so nothing was saved. Refresh and try again.';

// I say whether a role can ever be asked to decide on rejections.
function CanDecideRejections(role) {
  return DeciderRoles.includes(role);
}

// I handle rejection as two people's job: HR recommends, and only the assigned hiring manager decides.
function CreateRejectionService({ applicationStore, screeningService, sendRejection = () => {}, releaseInterviews = () => {} }) {
  // I use one response shape for the expected failures.
  function Refuse(status, error) {
    return { ok: false, status, error };
  }

  // I find an application only while its vacancy is still open.
  function FindOpenContext(applicationId) {
    const context = applicationStore.FindRejectionContext(applicationId);
    if (!context || !screeningService.ListRankedApplicationsForVacancy(context.vacancyId).ok) return null;
    return context;
  }

  // I record HR's recommendation. Sending it again changes nothing.
  function RecommendRejection(applicationId, actorId, reason) {
    const trimmedReason = String(reason || '').trim();
    if (trimmedReason.length > ReasonMaximumCharacters) {
      return Refuse(400, 'Keep the reason to 300 characters.');
    }
    const context = FindOpenContext(applicationId);
    if (!context) return Refuse(404, 'That application was not found on an open vacancy.');
    if (context.status === ApplicationStatuses.REJECTION_RECOMMENDED) return { ok: true, status: 200 };
    if (!applicationStore.MarkRejectionRecommended(applicationId, actorId, trimmedReason)) {
      return Refuse(409, 'Only a scored application that is still undecided can be recommended for rejection.');
    }
    return { ok: true, status: 200 };
  }

  // I let HR take a recommendation back before it is decided.
  function WithdrawRecommendation(applicationId) {
    if (!FindOpenContext(applicationId) || !applicationStore.WithdrawRejectionRecommendation(applicationId)) {
      return Refuse(409, 'There is no pending recommendation to withdraw.');
    }
    return { ok: true, status: 200 };
  }

  // I list what is waiting for this person, using the same anonymised rows HR sees.
  function ListPendingRejectionsForHiringManager(userId) {
    const applications = [];
    for (const vacancyId of applicationStore.ListVacancyIdsAwaitingDecision(userId)) {
      const screening = screeningService.ListRankedApplicationsForVacancy(vacancyId);
      if (!screening.ok) continue;
      for (const row of screening.rankedApplications) {
        if (row.stage !== ApplicationStatuses.REJECTION_RECOMMENDED) continue;
        applications.push(Object.assign({ vacancyId, jobTitle: screening.vacancy.jobTitle }, row));
      }
    }
    return { ok: true, status: 200, applications };
  }

  // I check every id before I save any of them.
  function DecideBatch(applicationIds, userId, { isConfirmed, isHold = false, note = '' }) {
    const ids = Array.isArray(applicationIds) ? [...new Set(applicationIds)] : [];
    if (!ids.length || ids.length > MaximumBatchSize || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
      return Refuse(400, 'Choose between 1 and 100 applications.');
    }
    const trimmedNote = String(note || '').trim();
    if (trimmedNote.length > NoteMaximumCharacters) return Refuse(400, 'Keep the note to 300 characters.');
    for (const applicationId of ids) {
      const context = FindOpenContext(applicationId);
      if (!context || context.hiringManagerId !== userId || context.status !== ApplicationStatuses.REJECTION_RECOMMENDED) {
        return Refuse(409, ChangedMessage);
      }
    }
    const decision = { isConfirmed, isHold, note: trimmedNote || null, onRejected: sendRejection, onConfirmed: releaseInterviews };
    if (!applicationStore.DecideRejections(ids, userId, decision).ok) return Refuse(409, ChangedMessage);
    return { ok: true, status: 200 };
  }

  // I reject at once, which also releases a held one, or with isHold keep them until the vacancy closes.
  function ConfirmRejections(applicationIds, userId, isHold) {
    return DecideBatch(applicationIds, userId, { isConfirmed: true, isHold: isHold === true });
  }

  // I send the applications back to the stage they came from.
  function OverrideRejections(applicationIds, userId, note) {
    return DecideBatch(applicationIds, userId, { isConfirmed: false, note });
  }

  return { RecommendRejection, WithdrawRecommendation, ListPendingRejectionsForHiringManager, ConfirmRejections, OverrideRejections };
}

module.exports = { CreateRejectionService, CanDecideRejections };
