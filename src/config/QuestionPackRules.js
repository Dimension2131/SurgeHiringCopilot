'use strict';

const { CanViewScreening } = require('./ScreeningPermissions');
const { CanRespondToInterviews } = require('./InterviewPermissions');

// I keep every code, limit and sentence behind the question pack here, so they can change in one place.
// A question pack is one list of interview questions per shortlisted candidate. It is aimed at the CV skills that were
// only partly met or not found, so interviewers can check them. It never shows to the candidate.

// QUEUED and RUNNING mean the AI is working. DRAFTED means a list of questions exists (HR may edit and approve it).
// NO_GAPS means the CV covered every skill, so the AI was skipped. FAILED means the AI could not write the list.
const QuestionPackStatuses = Object.freeze({
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  DRAFTED: 'DRAFTED',
  NO_GAPS: 'NO_GAPS',
  FAILED: 'FAILED',
});

// These are the CV judgements that count as a gap. A skill that was fully met is never a gap.
const GapJudgements = Object.freeze(['NOT_FOUND', 'PARTIAL']);

const QuestionPackLimits = Object.freeze({
  MAX_QUESTIONS: 8,
  TOPIC_MAX_CHARACTERS: 80,
  QUESTION_MAX_CHARACTERS: 400,
  GOOD_ANSWER_MAX_CHARACTERS: 600,
  EVIDENCE_MAX_CHARACTERS: 300,
  LIST_MAX_ROWS: 100,
});

const QuestionPackMessages = Object.freeze({
  NO_ACCESS: "You don't have access to question packs.",
  NOT_FOUND: 'That application was not found.',
  NOT_SHORTLISTED: 'A question pack can only be drafted for a shortlisted candidate on an open vacancy.',
  NOT_SCORED: 'This application has no CV evidence to draft questions from.',
  ALREADY_DRAFTING: 'A question pack is already being drafted. Check again in a moment.',
  NO_PACK: 'There is no question pack for this application.',
  NOT_EDITABLE: 'Only a drafted question pack can be changed.',
  CONFIRM_REPLACE: 'Drafting again replaces the current questions and removes the approval. Confirm to go on.',
  FIX_FIELDS: 'Please fix the questions marked below.',
  NOT_TEXT: 'Enter text.',
  QUESTION_REQUIRED: 'Write the question.',
  QUESTION_TOO_LONG: 'Keep the question to 400 characters or fewer.',
  GOOD_ANSWER_REQUIRED: 'Say what a good answer would show.',
  GOOD_ANSWER_TOO_LONG: 'Keep this to 600 characters or fewer.',
  TOPIC_TOO_LONG: 'Keep the topic to 80 characters or fewer.',
  TOO_MANY: 'A pack holds at most 8 questions. Delete one before adding another.',
  NOT_A_LIST: 'The questions must be a list.',
  NOTHING_TO_APPROVE: 'Add at least one question before approving.',
  NO_GAPS_TEXT: 'The CV evidence covers every skill, so no questions were drafted. Booking is not affected.',
  FAILED_TEXT: 'The AI could not write the questions. You can try again. Booking is not affected.',
});

// I say which roles manage packs (HR, the same people who screen) and which may read an approved one (the people who
// can be booked as interviewers). The service also checks that a reader has an accepted booking for the candidate.
function CanManageQuestionPacks(role) {
  return CanViewScreening(role);
}

function CanReadQuestionPacks(role) {
  return CanRespondToInterviews(role);
}

module.exports = { QuestionPackStatuses, GapJudgements, QuestionPackLimits, QuestionPackMessages, CanManageQuestionPacks, CanReadQuestionPacks };
