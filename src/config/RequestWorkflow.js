'use strict';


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

const RetiredStatuses = Object.freeze(['APPROVED', 'DECLINED']);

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

const SeniorityLadder = Object.freeze(Object.keys(SeniorityLabels));

const WorkArrangementLabels = Object.freeze({
  ON_SITE: 'On-site',
  HYBRID: 'Hybrid',
  REMOTE: 'Remote',
});

const InterviewerKinds = Object.freeze({
  HR_RECRUITER: 'HR_RECRUITER',
  SAME_JOB_ROLE_NEXT_LEVEL: 'SAME_JOB_ROLE_NEXT_LEVEL',
  PROJECT_LEAD: 'PROJECT_LEAD',
});

const ReviewSteps = Object.freeze({
  START_REVIEW: { from: [RequestStatuses.SUBMITTED], to: RequestStatuses.IN_REVIEW, eventType: 'REVIEW_STARTED' },
  SEND_BACK: { from: [RequestStatuses.IN_REVIEW], to: RequestStatuses.NEEDS_INFO, eventType: 'SENT_BACK', noteRequired: true },
  PROCEED: { from: [RequestStatuses.IN_REVIEW], to: RequestStatuses.REQUIREMENTS_ANALYSIS, eventType: 'PROCEEDED', noteRequired: false },
});

const OwnerEditableStatuses = Object.freeze([RequestStatuses.SUBMITTED, RequestStatuses.NEEDS_INFO]);

const WithdrawableStatuses = Object.freeze([
  RequestStatuses.SUBMITTED, RequestStatuses.IN_REVIEW, RequestStatuses.NEEDS_INFO,
  RequestStatuses.REQUIREMENTS_ANALYSIS, RequestStatuses.REQUIREMENTS_REVIEW, RequestStatuses.VACANCY_OPEN,
]);

function IsKnownChoice(table, value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value);
}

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
