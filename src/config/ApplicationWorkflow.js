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

module.exports = { ApplicationStatuses, CandidateApplicationStatusLabels, GetCandidateApplicationStatusLabel };
