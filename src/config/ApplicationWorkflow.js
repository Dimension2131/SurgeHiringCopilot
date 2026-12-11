'use strict';

const ApplicationStatuses = Object.freeze({ RECEIVED: 'RECEIVED' });
const CandidateApplicationStatusLabels = Object.freeze({ RECEIVED: 'Application received' });

// I keep the candidate-facing wording separate from the internal status so future workflow changes stay deliberate.
function GetCandidateApplicationStatusLabel(status) {
  return CandidateApplicationStatusLabels[status] || 'Application received';
}

module.exports = { ApplicationStatuses, CandidateApplicationStatusLabels, GetCandidateApplicationStatusLabel };
