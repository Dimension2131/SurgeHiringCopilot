'use strict';

const { Roles } = require('./Roles');
const { InterviewerKinds } = require('./RequestWorkflow');

// I keep the words and limits behind phase progress here. With interview feedback enabled, an interviewer-run phase
// is finished when every accepted panel member has scored every criterion. With feedback disabled for Sprint 1, HR
// confirms an interviewer-run phase after the accepted interview date. HR chat and Project Lead phases are marked
// completed by their assigned role in either mode.
const PhaseStates = Object.freeze({
  DONE: 'DONE',
  NOT_BOOKED: 'NOT_BOOKED',
  PANEL_INCOMPLETE: 'PANEL_INCOMPLETE',
  NOT_ACCEPTED: 'NOT_ACCEPTED',
  CRITERIA_NOT_SET: 'CRITERIA_NOT_SET',
  NOT_SCORED: 'NOT_SCORED',
  NOT_COMPLETED: 'NOT_COMPLETED',
  INTERVIEW_NOT_YET: 'INTERVIEW_NOT_YET',
  AWAITING_COMPLETION: 'AWAITING_COMPLETION',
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
  INTERVIEW_NOT_YET: 'interview date has not arrived',
  AWAITING_COMPLETION: 'interview held; HR must confirm the phase is complete',
});

const PhaseProgressMessages = Object.freeze({
  NO_ACCESS: "You don't have access to that.",
  NOT_FOUND: 'That application phase was not found.',
  FIX_FIELDS: 'Please fix the highlighted fields.',
  CHOOSE_APPLICATION: 'Choose an application.',
  CHOOSE_PHASE: 'Choose an interview phase.',
  NOT_OPEN: 'Only a shortlisted application on an open vacancy can have a phase completed.',
  NOT_UNSCORED: 'That phase is scored by an interviewer, so it is finished by scoring, not by marking it completed.',
  INTERVIEW_NOT_READY: 'This interview phase can only be marked completed after the full panel has accepted and the interview date has passed.',
  ALREADY_COMPLETED: 'That phase is already marked completed.',
  EARLIER_PREFIX: 'These earlier phases must be finished first: ',
  DECISION_PREFIX: 'These interview phases are not finished yet: ',
});

module.exports = { PhaseStates, CompletingRoles, PhaseProgressLimits, PhaseStateReasons, PhaseProgressMessages };
