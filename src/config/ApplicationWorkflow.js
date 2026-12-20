'use strict';

const { HiredCandidateLabel } = require('./OutcomeMessageRules');

// I list every stage an application can be in. RECEIVED is what the diagram calls APPLIED, and SHORTLISTED is
// the only stage where HR may see who the candidate is. HIRED and NOT_SELECTED are the two final stages.
const ApplicationStatuses = Object.freeze({ RECEIVED: 'RECEIVED', SHORTLISTED: 'SHORTLISTED',
  REJECTION_RECOMMENDED: 'REJECTION_RECOMMENDED', NOT_SELECTED: 'NOT_SELECTED', HIRED: 'HIRED' });

// I keep what the candidate reads separate from the internal stage. A shortlisted candidate sees
// "Under review", a neutral wording that does not reveal the internal stage. A decided or rejected application also
// reads "Under review" until HR sends the outcome message (Phase 13b); only then does the real wording show.
const CandidateApplicationStatusLabels = Object.freeze({
  RECEIVED: 'Application received',
  SHORTLISTED: 'Under review',
  REJECTION_RECOMMENDED: 'Under review',
  NOT_SELECTED: 'Not selected for this role',
  HIRED: HiredCandidateLabel,
});

// I turn an internal stage into the candidate's wording, falling back to the first label for an unknown stage.
// When the hiring manager has decided but the outcome has not been sent yet, the candidate must still read
// "Under review", so a no-hire cannot show itself early.
function GetCandidateApplicationStatusLabel(status, isOutcomeHeld = false) {
  if (isOutcomeHeld) return CandidateApplicationStatusLabels.SHORTLISTED;
  return CandidateApplicationStatusLabels[status] || CandidateApplicationStatusLabels.RECEIVED;
}

// I give the page the stage to draw on the candidate's timeline. It follows the same neutral rule as the label: a
// shortlisted, rejection-recommended or held application is UNDER_REVIEW, so the timeline can never show a decision
// early. A sent "position filled" or "vacancy withdrawn" message is CLOSED.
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
