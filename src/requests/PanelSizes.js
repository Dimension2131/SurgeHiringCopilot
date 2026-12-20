'use strict';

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
