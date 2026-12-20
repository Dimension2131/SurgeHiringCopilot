'use strict';

const { Roles } = require('../config/Roles');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');

const DeciderRoles = Object.freeze([Roles.PROJECT_LEADER]);
const ReasonMaximumCharacters = 300;
const NoteMaximumCharacters = 300;
const MaximumBatchSize = 100;
const ChangedMessage = 'Something in your selection has changed, so nothing was saved. Refresh and try again.';

function CanDecideRejections(role) {
  return DeciderRoles.includes(role);
}

function CreateRejectionService({ applicationStore, screeningService, sendRejection = () => {}, releaseInterviews = () => {} }) {
  function Refuse(status, error) {
    return { ok: false, status, error };
  }

  function FindOpenContext(applicationId) {
    const context = applicationStore.FindRejectionContext(applicationId);
    if (!context || !screeningService.ListRankedApplicationsForVacancy(context.vacancyId).ok) return null;
    return context;
  }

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

  function WithdrawRecommendation(applicationId) {
    if (!FindOpenContext(applicationId) || !applicationStore.WithdrawRejectionRecommendation(applicationId)) {
      return Refuse(409, 'There is no pending recommendation to withdraw.');
    }
    return { ok: true, status: 200 };
  }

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

  function ConfirmRejections(applicationIds, userId, isHold) {
    return DecideBatch(applicationIds, userId, { isConfirmed: true, isHold: isHold === true });
  }

  function OverrideRejections(applicationIds, userId, note) {
    return DecideBatch(applicationIds, userId, { isConfirmed: false, note });
  }

  return { RecommendRejection, WithdrawRecommendation, ListPendingRejectionsForHiringManager, ConfirmRejections, OverrideRejections };
}

module.exports = { CreateRejectionService, CanDecideRejections };
