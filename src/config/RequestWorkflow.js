'use strict';

// I keep everything that describes how a job requisition moves from the Project Leader through HR and
// on to an open vacancy in this one file: the statuses, the choices on the form, and which step can follow
// which. With the rules together I can change the workflow here without hunting through the routes.
// (The code and database still say "request"; the screens say "job requisition".)

// These are the statuses a requisition can have, in the order it normally moves through them. SUBMITTED
// is where every requisition starts. HR never approves or declines: HR either sends it back for more
// information or moves it on to requirements analysis. Only the Project Leader can stop it, by withdrawing it.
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

// These are the friendly names I show on screen for each status.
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

// These are statuses older versions of the app used that no longer exist. When I upgrade an old database,
// requisitions still in one of them are removed (see HiringRequestStore.js), as agreed for Phase 1.
const RetiredStatuses = Object.freeze(['APPROVED', 'DECLINED']);

// These are the choices for "why do you need this hire?" and "how senior is the role?" on the requisition form.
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

// These are the seniority levels from lowest to highest. The order of the labels above is the order of
// the ladder, so adding a level means putting it in the right place there. The interview rules use this to
// find "one level up" from a candidate's level.
const SeniorityLadder = Object.freeze(Object.keys(SeniorityLabels));

// Where the person will work: in the office, a mix of office and home, or fully remote.
const WorkArrangementLabels = Object.freeze({
  ON_SITE: 'On-site',
  HYBRID: 'Hybrid',
  REMOTE: 'Remote',
});

// This says who runs an interview phase. HR and the hiring manager are fixed kinds of person. The third
// kind follows my rule "same job role as the hire, one level above their seniority" (so an Intern is
// interviewed by a Junior).
const InterviewerKinds = Object.freeze({
  HR_RECRUITER: 'HR_RECRUITER',
  SAME_JOB_ROLE_NEXT_LEVEL: 'SAME_JOB_ROLE_NEXT_LEVEL',
  HIRING_MANAGER: 'HIRING_MANAGER',
});

// These are the named review steps HR can take, each with the status it starts from and the status it leads
// to. START_REVIEW happens on its own the first time HR opens a submitted requisition. When a Project Leader
// saves an edit of a sent-back requisition it goes back to SUBMITTED, but that happens inside the edit itself,
// so it is not a step in this list. The AI and vacancy steps after requirements analysis come in later
// phases; their statuses already exist so the database accepts them.
const ReviewSteps = Object.freeze({
  START_REVIEW: { from: [RequestStatuses.SUBMITTED], to: RequestStatuses.IN_REVIEW, eventType: 'REVIEW_STARTED' },
  SEND_BACK: { from: [RequestStatuses.IN_REVIEW], to: RequestStatuses.NEEDS_INFO, eventType: 'SENT_BACK', noteRequired: true },
  PROCEED: { from: [RequestStatuses.IN_REVIEW], to: RequestStatuses.REQUIREMENTS_ANALYSIS, eventType: 'PROCEEDED', noteRequired: false },
});

// While a requisition has one of these statuses the Project Leader can still change it. Editing a
// sent-back one resubmits it.
const OwnerEditableStatuses = Object.freeze([RequestStatuses.SUBMITTED, RequestStatuses.NEEDS_INFO]);

// The Project Leader can withdraw a requisition (with a reason) from any of these, which is every status
// before FILLED. A withdrawn requisition is final.
const WithdrawableStatuses = Object.freeze([
  RequestStatuses.SUBMITTED, RequestStatuses.IN_REVIEW, RequestStatuses.NEEDS_INFO,
  RequestStatuses.REQUIREMENTS_ANALYSIS, RequestStatuses.REQUIREMENTS_REVIEW, RequestStatuses.VACANCY_OPEN,
]);

// I check that a value is one of the keys of a lookup table above. I use it for every value that arrives
// from a form, so only the listed choices are ever accepted and saved.
function IsKnownChoice(table, value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value);
}

// I say whether a named review step can be taken from a status.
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
