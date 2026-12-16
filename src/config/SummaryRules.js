'use strict';

// I keep every code, limit and sentence behind the AI interview summary here, so they can change in one place.
// A summary is advice for HR about one interview phase of one application. Nothing in the workflow reads it.
const { CanViewScreening } = require('./ScreeningPermissions');

const SummaryStatuses = Object.freeze({ QUEUED: 'QUEUED', RUNNING: 'RUNNING', DRAFTED: 'DRAFTED', FAILED: 'FAILED' });

const SummaryBranches = Object.freeze({
  MORE_PHASES: 'MORE_PHASES',
  RECOMMEND_REJECT: 'RECOMMEND_REJECT',
  ALL_PHASES_FINISHED: 'ALL_PHASES_FINISHED',
});

const SummaryLimits = Object.freeze({
  SUMMARY_MAX_CHARACTERS: 1500,
  REASON_MAX_CHARACTERS: 400,
  SHORTEST_NAME_PART_CHARACTERS: 3,
});

const SummaryMessages = Object.freeze({
  NO_ACCESS: "You don't have access to interview summaries.",
  NOT_FOUND: 'That application was not found.',
  NOT_SHORTLISTED: 'A summary can only be drafted for a shortlisted candidate.',
  VACANCY_NOT_OPEN: 'A summary can only be drafted while the vacancy is open.',
  UNKNOWN_PHASE: 'That interview phase has no scores to summarise.',
  NOT_REVEALED: 'This phase can be summarised once every interviewer has scored every criterion.',
  ALREADY_DRAFTING: 'A summary is already being drafted. Check again in a moment.',
  CONFIRM_REPLACE: 'Drafting again replaces the current summary. Confirm to go on.',
});

// I hold the sentences the worker records when a draft cannot be kept, so HR sees why it failed.
const SummaryFailureMessages = Object.freeze({
  BRANCH_NOT_POSSIBLE: 'The AI suggested a next step that does not fit the interview phases that are left.',
  PHASE_NOT_READY: 'The scores for this phase changed, so the summary could not be drafted.',
});

// I say in plain words what each next step means, for the AI prompt.
const SummaryBranchMeanings = Object.freeze({
  MORE_PHASES: 'the candidate looks strong enough for the next interview phase',
  RECOMMEND_REJECT: 'the scores suggest stopping here',
  ALL_PHASES_FINISHED: 'this was the last phase and the candidate looks ready for the final decision',
});

// I keep the rules the mock AI uses: an average score below the line suggests stopping, and averages are shown to this many decimals.
const SummaryMockRules = Object.freeze({ RECOMMEND_REJECT_BELOW_AVERAGE_SCORE: 2.5, SHOWN_DECIMAL_PLACES: 1 });

const OutOfDateText = 'Out of date';
const RemovedNameText = '[name removed]';
const MemberLabelPrefix = 'Member ';

// Only HR recruiters, the same people who screen, may ask for or read a summary.
function CanManageInterviewSummaries(role) {
  return CanViewScreening(role);
}

module.exports = {
  SummaryStatuses, SummaryBranches, SummaryLimits, SummaryMessages, SummaryFailureMessages, SummaryBranchMeanings, SummaryMockRules,
  OutOfDateText, RemovedNameText, MemberLabelPrefix, CanManageInterviewSummaries,
};
