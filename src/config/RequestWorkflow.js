'use strict';

// Everything that describes how a hiring request moves from the Project Leader to HR's decision lives
// in this one file: the statuses, the choices on the form, and which status can follow which. Keeping
// the rules together means I can change the workflow here without hunting through the routes.

// The five statuses a request can have. SUBMITTED is where every request starts.
const RequestStatuses = Object.freeze({
  SUBMITTED: 'SUBMITTED',
  IN_REVIEW: 'IN_REVIEW',
  NEEDS_INFO: 'NEEDS_INFO',
  APPROVED: 'APPROVED',
  DECLINED: 'DECLINED',
});

// The friendly names shown on screen for each status.
const StatusLabels = Object.freeze({
  SUBMITTED: 'Submitted',
  IN_REVIEW: 'In review',
  NEEDS_INFO: 'Needs more information',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
});

// The choices for "why do you need this hire?" and "how senior is the role?" on the request form.
const ReasonLabels = Object.freeze({
  NEW_PROJECT: 'New project',
  GROWTH: 'Team growth',
  REPLACEMENT: 'Replacing someone',
});

const SeniorityLabels = Object.freeze({
  INTERN: 'Intern',
  JUNIOR: 'Junior',
  SENIOR: 'Senior',
  LEAD: 'Lead',
});

// The seniority levels in order from lowest to highest. The order of the labels above is the order of the
// ladder, so adding a level means putting it in the right place there. The interview rules use this to find
// "one level up" from a candidate's level.
const SeniorityLadder = Object.freeze(Object.keys(SeniorityLabels));

// Where the person will do the work: in the office, a mix of office and home, or fully remote.
const WorkArrangementLabels = Object.freeze({
  ON_SITE: 'On-site',
  HYBRID: 'Hybrid',
  REMOTE: 'Remote',
});

// Who runs an interview phase. HR and the hiring manager are fixed people-types. The third one follows the
// rule "same job role as the hire, one level above their seniority" (so an Intern is interviewed by a Junior).
const InterviewerKinds = Object.freeze({
  HR_RECRUITER: 'HR_RECRUITER',
  SAME_JOB_ROLE_NEXT_LEVEL: 'SAME_JOB_ROLE_NEXT_LEVEL',
  HIRING_MANAGER: 'HIRING_MANAGER',
});

// Which status HR can move a request to from each current status. APPROVED and DECLINED are final, so
// nothing can follow them. From NEEDS_INFO only the Project Leader can move things on (by resubmitting),
// although HR can still decline.
const AllowedTransitions = Object.freeze({
  SUBMITTED: [RequestStatuses.IN_REVIEW, RequestStatuses.NEEDS_INFO, RequestStatuses.APPROVED, RequestStatuses.DECLINED],
  IN_REVIEW: [RequestStatuses.NEEDS_INFO, RequestStatuses.APPROVED, RequestStatuses.DECLINED],
  NEEDS_INFO: [RequestStatuses.DECLINED],
  APPROVED: [],
  DECLINED: [],
});

// HR must explain themselves when they send a request back or decline it, so the Project Leader always
// knows what to do next (or why the answer was no).
const StatusesNeedingComment = Object.freeze([RequestStatuses.NEEDS_INFO, RequestStatuses.DECLINED]);

// While a request is in these statuses the Project Leader can still change it.
const OwnerEditableStatuses = Object.freeze([RequestStatuses.SUBMITTED, RequestStatuses.NEEDS_INFO]);

// While a request is in these statuses HR can still edit the job description. After a decision it is locked.
const DescriptionEditableStatuses = Object.freeze([
  RequestStatuses.SUBMITTED, RequestStatuses.IN_REVIEW, RequestStatuses.NEEDS_INFO,
]);

// Checks that a value is one of the keys of a lookup table above. I use it for every value that arrives
// from a form, so only the listed choices are ever accepted and saved.
function IsKnownChoice(table, value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value);
}

// Gives the statuses a request can move to from its current status (an empty list if it is final).
function ListNextStatuses(status) {
  return AllowedTransitions[status] || [];
}

module.exports = {
  RequestStatuses,
  StatusLabels,
  ReasonLabels,
  SeniorityLabels,
  SeniorityLadder,
  WorkArrangementLabels,
  InterviewerKinds,
  AllowedTransitions,
  StatusesNeedingComment,
  OwnerEditableStatuses,
  DescriptionEditableStatuses,
  IsKnownChoice,
  ListNextStatuses,
};
