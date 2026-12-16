'use strict';

const { Roles } = require('./Roles');
const { InterviewerKinds } = require('./RequestWorkflow');

// I keep the words and limits behind phase progress here. Progress says, for one application, which phases of its
// interview template are finished. A phase run by an interviewer is finished when its booking was accepted and every
// criterion is scored. A phase with no scoring (the HR chat and the Project Lead's final conversation) is finished
// when the right person marks it completed.
const PhaseStates = Object.freeze({
  DONE: 'DONE',
  NOT_BOOKED: 'NOT_BOOKED',
  PANEL_INCOMPLETE: 'PANEL_INCOMPLETE',
  NOT_ACCEPTED: 'NOT_ACCEPTED',
  CRITERIA_NOT_SET: 'CRITERIA_NOT_SET',
  NOT_SCORED: 'NOT_SCORED',
  NOT_COMPLETED: 'NOT_COMPLETED',
});

// I say which role may mark a phase of each unscored kind as completed. For a Project Lead phase the person must
// also be the requisition's hiring manager; the service checks that part.
const CompletingRoles = Object.freeze({
  [InterviewerKinds.HR_RECRUITER]: Roles.HR_RECRUITER,
  [InterviewerKinds.PROJECT_LEAD]: Roles.PROJECT_LEADER,
});

const PhaseProgressLimits = Object.freeze({
  LIST_MAX_ROWS: 200,
});

// I give the short reason shown after a phase name when a phase blocks a decision or a booking.
const PhaseStateReasons = Object.freeze({
  NOT_BOOKED: 'not booked yet',
  PANEL_INCOMPLETE: 'panel not complete',
  NOT_ACCEPTED: 'not accepted yet',
  CRITERIA_NOT_SET: 'criteria not set',
  NOT_SCORED: 'not fully scored',
  NOT_COMPLETED: 'not marked completed',
});

const PhaseProgressMessages = Object.freeze({
  NO_ACCESS: "You don't have access to that.",
  NOT_FOUND: 'That application phase was not found.',
  FIX_FIELDS: 'Please fix the highlighted fields.',
  CHOOSE_APPLICATION: 'Choose an application.',
  CHOOSE_PHASE: 'Choose an interview phase.',
  NOT_OPEN: 'Only a shortlisted application on an open vacancy can have a phase completed.',
  NOT_UNSCORED: 'That phase is scored by an interviewer, so it is finished by scoring, not by marking it completed.',
  ALREADY_COMPLETED: 'That phase is already marked completed.',
  EARLIER_PREFIX: 'These earlier phases must be finished first: ',
  DECISION_PREFIX: 'These interview phases are not finished yet: ',
});

module.exports = { PhaseStates, CompletingRoles, PhaseProgressLimits, PhaseStateReasons, PhaseProgressMessages };
