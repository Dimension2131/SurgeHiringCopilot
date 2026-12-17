'use strict';

// I keep the statuses, timings and stage plans of tracked AI operations here.
const { CanViewScreening } = require('./ScreeningPermissions');
const { CanReviewRequests } = require('./RequestPermissions');
const { CanManageQuestionPacks } = require('./QuestionPackRules');
const { CanManageInterviewSummaries } = require('./SummaryRules');

const ProgressStatuses = Object.freeze({
  QUEUED: 'QUEUED', RUNNING: 'RUNNING', WAITING_RETRY: 'WAITING_RETRY',
  COMPLETED: 'COMPLETED', MANUAL_REVIEW: 'MANUAL_REVIEW', FAILED: 'FAILED',
});
const FinishedStatuses = Object.freeze(['COMPLETED', 'MANUAL_REVIEW', 'FAILED']);

const HeartbeatIntervalMs = 15000;
const StaleHeartbeatMs = 45000;
const FinishedRetentionDays = 30;

// An indeterminate stage is one whose completion cannot be measured, so no percentage is shown during it.
const Stage = (key, label, indeterminate = false) => Object.freeze({ key, label, indeterminate });
const Plan = (...stages) => Object.freeze(stages);
const DraftPlan = (label) => Plan(Stage('PREPARING', 'Preparing the request'), Stage('AI_GENERATION', label, true), Stage('SAVING', 'Saving the draft'));

// A stage is listed only if the code has a real point where it begins and ends.
const StagePlans = Object.freeze({
  CV_ASSESSMENT: Plan(
    Stage('UPLOAD', 'Upload validated and stored'),
    Stage('FILE_SECURITY', 'Checking the uploaded file', true),
    Stage('EXTRACTING_TEXT', 'Extracting document text', true),
    Stage('OCR', 'Reading scanned pages', true),
    Stage('CONTENT_SECURITY', 'Checking extracted content', true),
    Stage('ASSESSMENT_PREPARATION', 'Preparing the extracted CV for assessment'),
    Stage('ANONYMISING', 'Removing identifying details'),
    Stage('AI_ASSESSMENT', 'Waiting for the AI assessment', true),
    Stage('EVIDENCE_VALIDATION', 'Validating evidence against the CV'),
    Stage('SCORING', 'Calculating assessment scores'),
    Stage('SAVING', 'Saving the assessment')),
  SKILLS: Plan(
    Stage('REQUEST_ANALYSIS', 'Analysing the job description'),
    Stage('SKILL_IDENTIFICATION', 'Identifying required skills', true),
    Stage('CATEGORISATION', 'Categorising identified skills'),
    Stage('VALIDATION', 'Validating skill names, categories and weights'),
    Stage('DEDUPLICATION', 'Checking for duplicate skills'),
    Stage('SAVING', 'Saving the skill list')),
  // The existing advert generator streams the advert but does not expose a trustworthy completion fraction.
  // It trims the returned text and validates the completed advert before the queue saves it.
  ADVERT: Plan(
    Stage('PREPARING', 'Analysing the requisition and preparing the prompt'),
    Stage('AI_GENERATION', 'Waiting for the AI advert', true),
    Stage('FORMATTING', 'Formatting the advert text'),
    Stage('VALIDATING', 'Validating the advert'),
    Stage('SAVING', 'Saving the advert')),
  // The rubric's criteria and weights are built from approved skills and template rules. AI drafts only the
  // descriptions; the plan represents both the deterministic build and the later description worker.
  RUBRIC: Plan(
    Stage('REQUIREMENT_ANALYSIS', 'Reviewing approved requirements'),
    Stage('CRITERION_GENERATION', 'Building rubric criteria'),
    Stage('WEIGHT_ASSIGNMENT', 'Applying criterion weights'),
    Stage('VALIDATION', 'Validating rubric criteria'),
    Stage('SAVING', 'Saving rubric criteria'),
    Stage('AI_DESCRIPTIONS', 'Generating score descriptions', true),
    Stage('DESCRIPTION_VALIDATION', 'Validating score descriptions'),
    Stage('SAVING_DESCRIPTIONS', 'Saving rubric descriptions')),
  OUTCOME_DRAFT: Plan(Stage('PREPARING', 'Preparing the message details'), Stage('AI_GENERATION', 'Waiting for the AI outcome message', true), Stage('VALIDATING', 'Validating the message'), Stage('SAVING', 'Saving the draft')),
  QUESTION_PACK: Plan(Stage('PREPARING', 'Preparing interview skill gaps'), Stage('AI_GENERATION', 'Waiting for the AI question pack', true), Stage('VALIDATING', 'Validating the questions'), Stage('SAVING', 'Saving the question pack')),
  INTERVIEW_SUMMARY: Plan(Stage('PREPARING', 'Preparing interview scores and notes'), Stage('AI_GENERATION', 'Waiting for the AI interview summary', true), Stage('VALIDATING', 'Checking the suggested next step'), Stage('SAVING', 'Saving the summary')),
});

// Non-CV operations are visible to their owner. Work without an initiating user can be shared inside the
// existing protected screen; CV progress is limited to HR screening users.
const ViewRules = Object.freeze({
  CV_ASSESSMENT: CanViewScreening,
  SKILLS: CanReviewRequests,
  ADVERT: CanReviewRequests,
  RUBRIC: CanReviewRequests,
  OUTCOME_DRAFT: CanViewScreening,
  QUESTION_PACK: CanManageQuestionPacks,
  INTERVIEW_SUMMARY: CanManageInterviewSummaries,
});


function CanViewOperation(user, operation) {
  if (!user || !operation) return false;
  if (operation.operationType === 'CV_ASSESSMENT') return CanViewScreening(user.role);
  // An explicitly owned operation is private to that owner. Role-based sharing is reserved for system-generated
  // work without an initiating user (for example, automatic vacancy-closure messages).
  if (operation.ownerId !== null) return operation.ownerId === user.id;
  const rule = ViewRules[operation.operationType];
  return Boolean(rule && rule(user.role));
}

function ListViewableTypes(user) {
  if (!user) return [];
  return Object.keys(ViewRules).filter((operationType) => ViewRules[operationType](user.role));
}

module.exports = { ProgressStatuses, FinishedStatuses, HeartbeatIntervalMs, StaleHeartbeatMs, FinishedRetentionDays, StagePlans, CanViewOperation, ListViewableTypes };
