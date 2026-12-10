'use strict';

// Everything that describes how a job requisition moves from the Project Leader through HR and on to an open
// vacancy lives in this one file: the statuses, the choices on the form, and which step can follow which.
// Keeping the rules together means I can change the workflow here without hunting through the routes.
// (The code and database still say "request"; the screens say "job requisition".)

// The statuses a requisition can have, in the order it normally moves through them. SUBMITTED is where every
// requisition starts. HR never approves or declines: HR either sends it back for more information or moves
// it on to requirements analysis. Only the Project Leader can stop it, by withdrawing it.
const RequestStatuses = Object.freeze({
  SUBMITTED: 'SUBMITTED',
  IN_REVIEW: 'IN_REVIEW',
  NEEDS_INFO: 'NEEDS_INFO',
  REQUIREMENTS_ANALYSIS: 'REQUIREMENTS_ANALYSIS',
  REQUIREMENTS_REVIEW: 'REQUIREMENTS_REVIEW',
  VACANCY_OPEN: 'VACANCY_OPEN',
  FILLED: 'FILLED',
  WITHDRAWN: 'WITHDRAWN',
});

// The friendly names shown on screen for each status.
const StatusLabels = Object.freeze({
  SUBMITTED: 'Submitted',
  IN_REVIEW: 'In review',
  NEEDS_INFO: 'Needs more information',
  REQUIREMENTS_ANALYSIS: 'Requirements analysis',
  REQUIREMENTS_REVIEW: 'Requirements review',
  VACANCY_OPEN: 'Vacancy open',
  FILLED: 'Filled',
  WITHDRAWN: 'Withdrawn',
});

// Statuses that older versions of the app used and that no longer exist. Requisitions still in one of these
// are removed when an old database is upgraded (see HiringRequestStore), as agreed for Phase 1.
const RetiredStatuses = Object.freeze(['APPROVED', 'DECLINED']);

// The choices for "why do you need this hire?" and "how senior is the role?" on the requisition form.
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

// The named steps people can take, with the status each one starts from and the status it leads to.
// START_REVIEW happens on its own the first time HR opens a submitted requisition. RESUBMIT happens when the
// Project Leader saves their edit of a sent-back requisition. The AI and vacancy steps after requirements
// analysis are added in later phases; their statuses already exist so the database accepts them.
const ReviewSteps = Object.freeze({
  START_REVIEW: { from: [RequestStatuses.SUBMITTED], to: RequestStatuses.IN_REVIEW, eventType: 'REVIEW_STARTED' },
  SEND_BACK: { from: [RequestStatuses.IN_REVIEW], to: RequestStatuses.NEEDS_INFO, eventType: 'SENT_BACK', noteRequired: true },
  PROCEED: { from: [RequestStatuses.IN_REVIEW], to: RequestStatuses.REQUIREMENTS_ANALYSIS, eventType: 'PROCEEDED', noteRequired: false },
});

// While a requisition is in these statuses the Project Leader can still change it. Editing a sent-back one
// resubmits it.
const OwnerEditableStatuses = Object.freeze([RequestStatuses.SUBMITTED, RequestStatuses.NEEDS_INFO]);

// The Project Leader can withdraw a requisition (with a reason) from any of these, which is every status
// before FILLED. A withdrawn requisition is final.
const WithdrawableStatuses = Object.freeze([
  RequestStatuses.SUBMITTED, RequestStatuses.IN_REVIEW, RequestStatuses.NEEDS_INFO,
  RequestStatuses.REQUIREMENTS_ANALYSIS, RequestStatuses.REQUIREMENTS_REVIEW, RequestStatuses.VACANCY_OPEN,
]);

// Checks that a value is one of the keys of a lookup table above. I use it for every value that arrives
// from a form, so only the listed choices are ever accepted and saved.
function IsKnownChoice(table, value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value);
}

// Says whether a named review step can be taken from a status.
function CanTakeStep(stepName, status) {
  const step = ReviewSteps[stepName];
  return Boolean(step) && step.from.includes(status);
}

module.exports = {
  RequestStatuses,
  StatusLabels,
  RetiredStatuses,
  ReasonLabels,
  SeniorityLabels,
  SeniorityLadder,
  WorkArrangementLabels,
  InterviewerKinds,
  ReviewSteps,
  OwnerEditableStatuses,
  WithdrawableStatuses,
  IsKnownChoice,
  CanTakeStep,
};
