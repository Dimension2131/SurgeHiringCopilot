'use strict';

// I check the panel sizes a Project Lead suggests, one per interviewer-run phase, and turn them into the text I
// store. Only sizes above the default are kept, so an untouched requisition reads the same as one saved before panels.
const { PanelSizeLimits } = require('../config/PanelRules');
const { InterviewerKinds } = require('../config/RequestWorkflow');

function ReadPanelSizes(input, phases) {
  const chosen = input && typeof input === 'object' ? input : {};
  const panelPhases = phases.filter((phase) => phase.interviewerKind === InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL);
  const isAllowed = (position, value) => panelPhases.some((phase) => String(phase.position) === position)
    && Number.isInteger(Number(value)) && Number(value) >= PanelSizeLimits.MINIMUM && Number(value) <= PanelSizeLimits.MAXIMUM;
  if (!Object.entries(chosen).every(([position, value]) => isAllowed(position, value))) {
    return { ok: false, error: 'Choose a panel of 1 to 4 for each interviewer phase.' };
  }
  const kept = panelPhases.map((phase) => [String(phase.position), Number(chosen[phase.position] || PanelSizeLimits.DEFAULT)])
    .filter(([, size]) => size !== PanelSizeLimits.DEFAULT);
  return { ok: true, text: JSON.stringify(Object.fromEntries(kept)) };
}

// I read the size the Project Lead suggested for one phase from the text I stored. A missing, damaged or out of range
// value means the default size, so a requisition saved before panels books one interviewer, as it always did.
function FindSuggestedPanelSize(storedText, phasePosition) {
  let sizes = {};
  try {
    sizes = JSON.parse(storedText || '{}') || {};
  } catch (error) {
    return PanelSizeLimits.DEFAULT;
  }
  const size = Number(sizes[String(phasePosition)]);
  return Number.isInteger(size) && size >= PanelSizeLimits.MINIMUM && size <= PanelSizeLimits.MAXIMUM ? size : PanelSizeLimits.DEFAULT;
}

module.exports = { ReadPanelSizes, FindSuggestedPanelSize };
