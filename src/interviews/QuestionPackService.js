'use strict';

// I let HR draft, edit, approve and delete the question pack of a shortlisted candidate, and I let an interviewer read
// an approved pack. The code finds the gaps and their order; the AI only writes a question and a "good answer shows"
// line for each gap (see DraftQuestionPack in GeminiClient). Nothing here blocks booking: no booking rule reads a pack.
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses } = require('../config/RequestWorkflow');
const {
  QuestionPackStatuses, GapJudgements, QuestionPackLimits, QuestionPackMessages, CanManageQuestionPacks, CanReadQuestionPacks,
} = require('../config/QuestionPackRules');

const ScoredStatus = 'ASSESSED';
const MustHaveCategory = 'MUST_HAVE';

// I use one response shape for the expected failures.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

// I order two gaps: must-haves first, then the heavier weight, then "no evidence" before "partly met", then by name,
// so the order is the same every time for the same CV.
function CompareGaps(first, second) {
  const firstIsMustHave = first.category === MustHaveCategory ? 0 : 1;
  const secondIsMustHave = second.category === MustHaveCategory ? 0 : 1;
  if (firstIsMustHave !== secondIsMustHave) return firstIsMustHave - secondIsMustHave;
  if (first.weight !== second.weight) return (second.weight || 0) - (first.weight || 0);
  if (first.judgement !== second.judgement) return GapJudgements.indexOf(first.judgement) - GapJudgements.indexOf(second.judgement);
  return String(first.skillName).localeCompare(String(second.skillName));
}

// I find the gaps in a stored list of CV judgements: skills marked partial or not found, ordered by CompareGaps, at
// most the pack limit. Each gap gets a number the AI answers by. Only a partly met skill keeps its evidence quote.
function FindQuestionGaps(judgements) {
  return (Array.isArray(judgements) ? judgements : [])
    .filter((judgement) => judgement && GapJudgements.includes(judgement.judgement) && typeof judgement.skillName === 'string' && judgement.skillName.trim())
    .sort(CompareGaps)
    .slice(0, QuestionPackLimits.MAX_QUESTIONS)
    .map((judgement, index) => ({
      id: index + 1,
      skillName: judgement.skillName.trim(),
      category: judgement.category || null,
      weight: judgement.weight || null,
      judgement: judgement.judgement,
      evidenceQuote: judgement.judgement === 'PARTIAL' ? String(judgement.evidenceQuote || '').slice(0, QuestionPackLimits.EVIDENCE_MAX_CHARACTERS) : '',
    }));
}

// I check one question HR typed and say what is wrong with it, if anything.
function FindQuestionProblems(item) {
  const problems = {};
  if (!item || typeof item !== 'object' || typeof item.question !== 'string' || typeof item.goodAnswer !== 'string') {
    problems.question = QuestionPackMessages.NOT_TEXT;
    return problems;
  }
  const questionLength = item.question.trim().length;
  const goodAnswerLength = item.goodAnswer.trim().length;
  if (questionLength === 0) problems.question = QuestionPackMessages.QUESTION_REQUIRED;
  else if (questionLength > QuestionPackLimits.QUESTION_MAX_CHARACTERS) problems.question = QuestionPackMessages.QUESTION_TOO_LONG;
  if (goodAnswerLength === 0) problems.goodAnswer = QuestionPackMessages.GOOD_ANSWER_REQUIRED;
  else if (goodAnswerLength > QuestionPackLimits.GOOD_ANSWER_MAX_CHARACTERS) problems.goodAnswer = QuestionPackMessages.GOOD_ANSWER_TOO_LONG;
  if (item.topic !== undefined && item.topic !== null && (typeof item.topic !== 'string' || item.topic.trim().length > QuestionPackLimits.TOPIC_MAX_CHARACTERS)) {
    problems.topic = QuestionPackMessages.TOPIC_TOO_LONG;
  }
  return problems;
}

// I build the question service. onDraftQueued wakes the AI worker after a draft has been queued.
function CreateQuestionPackService({ questionStore, logger, onDraftQueued = () => {}, operationProgressService = null }) {
  // I describe a pack for HR: its state, the text HR sees for the two states with no questions, and the questions.
  function DescribePackForHr(pack) {
    if (!pack) return { status: null, questions: [], isApproved: false, canApprove: false, message: '' };
    const failureDetail = pack.status === QuestionPackStatuses.FAILED && typeof pack.errorMessage === 'string'
      ? pack.errorMessage.replace(/[\r\n\t]+/g, ' ').slice(0, 240) : '';
    const message = pack.status === QuestionPackStatuses.NO_GAPS ? QuestionPackMessages.NO_GAPS_TEXT
      : pack.status === QuestionPackStatuses.FAILED
        ? QuestionPackMessages.FAILED_TEXT + (failureDetail ? ' Details: ' + failureDetail : '') : '';
    const isApproved = pack.status === QuestionPackStatuses.DRAFTED && Boolean(pack.approvedAt);
    return {
      status: pack.status, message, isApproved, approvedAt: pack.approvedAt,
      isDrafting: pack.status === QuestionPackStatuses.QUEUED || pack.status === QuestionPackStatuses.RUNNING,
      canApprove: pack.status === QuestionPackStatuses.DRAFTED && pack.questions.length > 0 && !isApproved,
      questions: pack.questions.map((item) => ({ topic: item.topic || '', question: item.question, goodAnswer: item.goodAnswer })),
    };
  }

  // I say what the limits are, so the page and the server agree.
  function DescribeLimits() {
    return { maxQuestions: QuestionPackLimits.MAX_QUESTIONS, topicMax: QuestionPackLimits.TOPIC_MAX_CHARACTERS, questionMax: QuestionPackLimits.QUESTION_MAX_CHARACTERS, goodAnswerMax: QuestionPackLimits.GOOD_ANSWER_MAX_CHARACTERS };
  }

  // I check the caller may manage packs and that the application id is a whole number.
  function CheckManager(user, applicationId) {
    if (!user || !CanManageQuestionPacks(user.role)) return Refuse(403, QuestionPackMessages.NO_ACCESS);
    if (!Number.isInteger(applicationId) || applicationId < 1) return Refuse(404, QuestionPackMessages.NOT_FOUND);
    return null;
  }

  // I return the pack of one application (or the empty state) for HR.
  function GetPackForHr(user, applicationId) {
    const refusal = CheckManager(user, applicationId);
    if (refusal) return refusal;
    if (!questionStore.FindDraftingInput(applicationId)) return Refuse(404, QuestionPackMessages.NOT_FOUND);
    return { ok: true, status: 200, pack: DescribePackForHr(questionStore.FindPack(applicationId)), limits: DescribeLimits() };
  }

  // I start a draft when HR clicks "Draft question pack". With no gaps I say so and skip the AI. If questions already
  // exist, I refuse until HR confirms, because drafting again replaces them and removes the approval.
  function DraftPack(user, applicationId, body) {
    const refusal = CheckManager(user, applicationId);
    if (refusal) return refusal;
    const input = questionStore.FindDraftingInput(applicationId);
    if (!input) return Refuse(404, QuestionPackMessages.NOT_FOUND);
    if (input.applicationStatus !== ApplicationStatuses.SHORTLISTED || input.requestStatus !== RequestStatuses.VACANCY_OPEN) return Refuse(409, QuestionPackMessages.NOT_SHORTLISTED);
    if (input.assessmentStatus !== ScoredStatus || !input.judgements.length) return Refuse(409, QuestionPackMessages.NOT_SCORED);

    const existing = questionStore.FindPack(applicationId);
    if (existing && (existing.status === QuestionPackStatuses.QUEUED || existing.status === QuestionPackStatuses.RUNNING)) return Refuse(409, QuestionPackMessages.ALREADY_DRAFTING);
    const hasQuestionsToReplace = existing && existing.status === QuestionPackStatuses.DRAFTED && existing.questions.length > 0;
    if (hasQuestionsToReplace && !(body && body.replaceExisting === true)) return Refuse(409, QuestionPackMessages.CONFIRM_REPLACE);

    const gaps = FindQuestionGaps(input.judgements);
    if (!questionStore.StartPack(applicationId, gaps, user.id)) return Refuse(409, QuestionPackMessages.ALREADY_DRAFTING);
    if (gaps.length) {
      // The queued operation is visible immediately; the worker reuses it by its application subject.
      try { if (operationProgressService) operationProgressService.Create({ operationType: 'QUESTION_PACK', subjectType: 'APPLICATION', subjectId: applicationId, ownerId: user.id }); }
      catch (error) { if (logger && typeof logger.LogWarn === 'function') logger.LogWarn('Question-pack progress could not be created: ' + error.name); }
      onDraftQueued();
    }
    logger.LogInfo('Question pack for application ' + applicationId + (gaps.length ? ' was queued with ' + gaps.length + ' gap(s).' : ' has no gaps, so the AI was skipped.'));
    return { ok: true, status: 200, pack: DescribePackForHr(questionStore.FindPack(applicationId)), limits: DescribeLimits() };
  }

  // I save HR's whole edited list (edit, delete and add are all a new list). Saving removes any approval.
  function SavePack(user, applicationId, body) {
    const refusal = CheckManager(user, applicationId);
    if (refusal) return refusal;
    const pack = questionStore.FindPack(applicationId);
    if (!pack) return Refuse(404, QuestionPackMessages.NO_PACK);
    if (pack.status !== QuestionPackStatuses.DRAFTED) return Refuse(409, QuestionPackMessages.NOT_EDITABLE);
    const list = body && body.questions;
    if (!Array.isArray(list)) return Refuse(400, QuestionPackMessages.NOT_A_LIST);
    if (list.length > QuestionPackLimits.MAX_QUESTIONS) return Refuse(400, QuestionPackMessages.TOO_MANY);

    const fields = {};
    list.forEach((item, index) => {
      const problems = FindQuestionProblems(item);
      Object.keys(problems).forEach((name) => { fields[name + '-' + index] = problems[name]; });
    });
    if (Object.keys(fields).length > 0) return Refuse(400, QuestionPackMessages.FIX_FIELDS, fields);

    const questions = list.map((item) => ({ topic: typeof item.topic === 'string' ? item.topic.trim() : '', question: item.question.trim(), goodAnswer: item.goodAnswer.trim() }));
    if (!questionStore.SaveEdits(applicationId, questions)) return Refuse(409, QuestionPackMessages.NOT_EDITABLE);
    return { ok: true, status: 200, pack: DescribePackForHr(questionStore.FindPack(applicationId)), limits: DescribeLimits() };
  }

  // I approve a drafted pack that has at least one question. Approving twice changes nothing.
  function ApprovePack(user, applicationId) {
    const refusal = CheckManager(user, applicationId);
    if (refusal) return refusal;
    const pack = questionStore.FindPack(applicationId);
    if (!pack) return Refuse(404, QuestionPackMessages.NO_PACK);
    if (pack.status !== QuestionPackStatuses.DRAFTED) return Refuse(409, QuestionPackMessages.NOT_EDITABLE);
    if (!pack.questions.length) return Refuse(409, QuestionPackMessages.NOTHING_TO_APPROVE);
    if (!pack.approvedAt) questionStore.Approve(applicationId, user.id);
    return { ok: true, status: 200, pack: DescribePackForHr(questionStore.FindPack(applicationId)), limits: DescribeLimits() };
  }

  // I delete a pack, so interviewers lose it at once. HR may draft a new one later.
  function DeletePack(user, applicationId) {
    const refusal = CheckManager(user, applicationId);
    if (refusal) return refusal;
    if (!questionStore.DeletePack(applicationId)) return Refuse(404, QuestionPackMessages.NO_PACK);
    return { ok: true, status: 200, pack: DescribePackForHr(null), limits: DescribeLimits() };
  }

  // I list the approved packs an interviewer may read. Each has the neutral application number only, never a name.
  function ListPacksForInterviewer(user) {
    if (!user || !CanReadQuestionPacks(user.role)) return Refuse(403, QuestionPackMessages.NO_ACCESS);
    const packs = questionStore.ListReadableForInterviewer(user.id).map((pack) => ({
      label: AnonymousLabelPrefix + pack.applicationId, jobTitle: pack.jobTitle,
      questions: pack.questions.map((item) => ({ topic: item.topic || '', question: item.question, goodAnswer: item.goodAnswer })),
    }));
    return { ok: true, status: 200, packs };
  }

  return { GetPackForHr, DraftPack, SavePack, ApprovePack, DeletePack, ListPacksForInterviewer };
}

module.exports = { CreateQuestionPackService, FindQuestionGaps };
