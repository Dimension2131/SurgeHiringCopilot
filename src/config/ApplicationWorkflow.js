'use strict';

const { HiredCandidateLabel } = require('./OutcomeMessageRules');

const ApplicationStatuses = Object.freeze({ RECEIVED: 'RECEIVED', SHORTLISTED: 'SHORTLISTED',
  REJECTION_RECOMMENDED: 'REJECTION_RECOMMENDED', NOT_SELECTED: 'NOT_SELECTED', HIRED: 'HIRED' });

const CandidateApplicationStatusLabels = Object.freeze({
  RECEIVED: 'Application received',
  SHORTLISTED: 'Under review',
  REJECTION_RECOMMENDED: 'Under review',
  NOT_SELECTED: 'Not selected for this role',
  HIRED: HiredCandidateLabel,
});

function GetCandidateApplicationStatusLabel(status, isOutcomeHeld = false) {
  if (isOutcomeHeld) return CandidateApplicationStatusLabels.SHORTLISTED;
  return CandidateApplicationStatusLabels[status] || CandidateApplicationStatusLabels.RECEIVED;
}

const CandidateApplicationStages = Object.freeze({ RECEIVED: 'RECEIVED', UNDER_REVIEW: 'UNDER_REVIEW', HIRED: 'HIRED',
  NOT_SELECTED: 'NOT_SELECTED', CLOSED: 'CLOSED' });

function GetCandidateApplicationStage(status, isOutcomeHeld = false, isClosed = false) {
  if (isClosed) return CandidateApplicationStages.CLOSED;
  if (isOutcomeHeld) return CandidateApplicationStages.UNDER_REVIEW;
  if (status === ApplicationStatuses.SHORTLISTED || status === ApplicationStatuses.REJECTION_RECOMMENDED) return CandidateApplicationStages.UNDER_REVIEW;
  if (status === ApplicationStatuses.HIRED) return CandidateApplicationStages.HIRED;
  if (status === ApplicationStatuses.NOT_SELECTED) return CandidateApplicationStages.NOT_SELECTED;
  return CandidateApplicationStages.RECEIVED;
}

module.exports = { ApplicationStatuses, CandidateApplicationStatusLabels, GetCandidateApplicationStatusLabel, CandidateApplicationStages, GetCandidateApplicationStage };
