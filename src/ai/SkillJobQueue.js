'use strict';

const { RedactCvText } = require('../applications/ApplicationRedaction');
const { ValidateApplicationAssessment } = require('../applications/ApplicationAssessment');
const { CalculateApplicationScore, IsCvAssessableCriterion } = require('../applications/ApplicationScoring');
const { SummaryFailureMessages } = require('../config/SummaryRules');

// One worker drains every existing AI queue. All tasks share the same retry policy so provider
// outages cannot make one feature behave very differently from another.
function CreateSkillJobQueue({ aiStore, requestStore, vacancyStore, applicationStore, outcomeStore, questionPackStore, summaryStore, summaryService, geminiClient, logger, retryDelays }) {
  // The prior 1/2/4-second retry sequence caused rapid repeat calls during provider incidents.
  // Tests can still inject short delays; production defaults use a slower bounded exponential schedule.
  const Delays = Array.isArray(retryDelays) && retryDelays.length ? retryDelays : [5000, 15000, 45000, 90000];
  let IsRunning = false;
  let IsStopped = false;
  let PendingWait = null;
  let CurrentJobLabel = null;
  let HasLoggedIdle = false;
  const ProgressIntervalMs = 15000;

  function LogInfo(message) {
    if (logger && typeof logger.LogInfo === 'function') logger.LogInfo(message);
  }

  function LogWarn(message) {
    if (logger && typeof logger.LogWarn === 'function') logger.LogWarn(message);
  }

  function FormatAssessmentQueueStats() {
    if (!applicationStore || typeof applicationStore.GetAssessmentQueueStats !== 'function') return null;
    const stats = applicationStore.GetAssessmentQueueStats();
    return 'Application assessments: ' + stats.queued + ' queued, ' + stats.running + ' running, ' +
      stats.completed + ' completed, ' + stats.failed + ' failed; application states: ' +
      stats.pendingApplications + ' pending, ' + stats.runningApplications + ' running, ' +
      stats.assessedApplications + ' assessed, ' + stats.manualReviewApplications + ' manual review.';
  }

  function LogAssessmentQueueStats(prefix) {
    try {
      const summary = FormatAssessmentQueueStats();
      if (summary) LogInfo(prefix + summary);
    } catch (error) {
      LogWarn('Could not read the application assessment queue status: ' + ErrorMessage(error, 'database status query failed.'));
    }
  }

  // Gemini does not stream a meaningful percentage for these calls, so report honest elapsed-time heartbeats.
  // This makes a slow provider request visible without pretending that a percentage is available.
  async function RunWithProgress(label, operation) {
    const startedAt = Date.now();
    CurrentJobLabel = label;
    LogInfo(label + ' started; waiting for the AI provider response.');
    const heartbeat = setInterval(() => {
      const elapsedSeconds = Math.max(1, Math.floor((Date.now() - startedAt) / 1000));
      LogInfo(label + ' is still processing (' + elapsedSeconds + 's elapsed).');
    }, ProgressIntervalMs);
    if (heartbeat && typeof heartbeat.unref === 'function') heartbeat.unref();
    try {
      const result = await operation();
      const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      LogInfo(label + ' received a response after ' + elapsedSeconds + 's.');
      return result;
    } catch (error) {
      const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      LogWarn(label + ' stopped after ' + elapsedSeconds + 's: ' + ErrorMessage(error, 'AI provider request failed.'));
      throw error;
    } finally {
      clearInterval(heartbeat);
      CurrentJobLabel = null;
    }
  }

  function LogQueueIdle() {
    if (HasLoggedIdle) return;
    HasLoggedIdle = true;
    LogInfo('AI worker is idle; no queued AI jobs were found.');
    LogAssessmentQueueStats('Queue status — ');
  }

  function Wait(milliseconds) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (PendingWait && PendingWait.timer === timer) PendingWait = null;
        resolve();
      }, Math.max(0, milliseconds));
      if (typeof timer.unref === 'function') timer.unref();
      PendingWait = { timer, resolve };
    });
  }

  function IsRetryable(error) {
    if (!error || error.retryable === false) return false;
    return error.status === 408 || error.status === 429 ||
      (error.status >= 500 && error.status <= 599) ||
      error.name === 'TimeoutError' || error.name === 'TypeError';
  }

  function GetRetryDelayMs(error, attempt) {
    const baseDelay = Delays[Math.max(0, Math.min(Delays.length - 1, attempt - 1))];
    const providerDelay = error && Number.isFinite(error.retryAfterMs) ? Math.max(0, error.retryAfterMs) : 0;
    const delay = Math.max(baseDelay, providerDelay);
    // Positive jitter avoids multiple workers/processes retrying at exactly the same moment.
    return Math.round(delay + (delay * 0.15 * Math.random()));
  }

  async function WaitForRetry(error, attempt, label) {
    const delay = GetRetryDelayMs(error, attempt);
    const status = error && error.status ? 'HTTP ' + error.status : (error && error.name) || 'temporary provider error';
    const reason = error && error.providerMessage ? ': ' + String(error.providerMessage).slice(0, 180) : '';
    logger.LogWarn(label + ' will retry after ' + Math.ceil(delay / 1000) + 's (' + status + reason + ').');
    await Wait(delay);
  }

  function ErrorMessage(error, fallback) {
    return error && error.message ? String(error.message).slice(0, 300) : fallback;
  }

  // I process one claimed skill job; the queue row records each attempt before the provider is called.
  async function ProcessJob(job) {
    const request = requestStore.FindById(job.requestId);
    if (!request) { aiStore.FailJob(job.id, 'The job requisition no longer exists.'); return; }
    try {
      const skills = await RunWithProgress('AI skill job ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.GenerateSkills(request.jobDescription, request.jobTitle));
      aiStore.SaveGeneratedSkills(job, skills);
      logger.LogInfo('AI skill job ' + job.id + ' completed for requisition ' + job.requestId + '.');
    } catch (error) {
      const message = ErrorMessage(error, 'AI skill generation failed.');
      if (IsStopped) { aiStore.RetryJob(job.id, message); return; }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        aiStore.RetryJob(job.id, message);
        await WaitForRetry(error, job.attempts, 'AI skill job ' + job.id);
      } else {
        aiStore.FailJob(job.id, message);
        logger.LogError('AI skill job ' + job.id + ' failed: ' + message);
      }
    }
  }

  // Vacancy advert generation shares provider recovery with every other task.
  async function ProcessAdvertJob(job) {
    const request = requestStore.FindById(job.requestId);
    if (!request) { vacancyStore.FailAdvertJob(job.id, 'The job requisition no longer exists.'); return; }
    try {
      const advert = await RunWithProgress('AI advert job ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.GenerateAdvert({
        jobTitle: request.jobTitle, seniority: request.seniority, location: request.location,
        workArrangement: request.workArrangement, positions: request.positions,
        jobDescription: request.jobDescription, skills: aiStore.ListSkills(job.requestId),
      }, (progressText, progressMode) => vacancyStore.UpdateAdvertProgress(job.id, progressText, progressMode)));
      if (typeof advert !== 'string' || advert.trim().length < 100 || advert.trim().length > 12000) {
        throw new Error('Advert generation returned empty or incomplete text. No draft was saved.');
      }
      const savedAdvert = vacancyStore.SaveDraft(job.requestId, advert.trim());
      if (!savedAdvert || typeof savedAdvert.advertText !== 'string' || savedAdvert.advertText.trim().length < 100) {
        throw new Error('The generated advert could not be confirmed in storage. Please retry generation.');
      }
      vacancyStore.FinishAdvertJob(job.id);
      logger.LogInfo('AI advert job ' + job.id + ' completed for requisition ' + job.requestId + '.');
    } catch (error) {
      const message = ErrorMessage(error, 'AI advert generation failed.');
      if (IsStopped) { vacancyStore.RetryAdvertJob(job.id, message); return; }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        vacancyStore.RetryAdvertJob(job.id, message);
        await WaitForRetry(error, job.attempts, 'AI advert job ' + job.id);
      } else {
        vacancyStore.FailAdvertJob(job.id, message);
        logger.LogError('AI advert job ' + job.id + ' failed: ' + message);
      }
    }
  }

  // I assess one application only after local redaction has removed identity and organisation details.
  async function ProcessApplicationJob(job) {
    LogInfo('Application assessment ' + job.id + ' claimed for application ' + job.applicationId + ' (attempt ' + job.attempts + '). Preparing CV and assessment criteria.');
    const application = applicationStore.FindAssessmentInput(job.applicationId);
    if (!application || application.cvRetentionDeletedAt || !application.cvText) {
      applicationStore.SetManualReview(job, 'The CV text is unavailable; manual review is required.');
      return;
    }

    const redaction = RedactCvText(application.cvText);
    if (!redaction.ok) {
      applicationStore.SetManualReview(job, redaction.reason);
      logger.LogWarn('Application ' + job.applicationId + ' was sent for manual review because local CV redaction was not safe.');
      return;
    }

    const rubric = vacancyStore.ListRubric(application.requestId);
    const cvRubric = rubric.filter(IsCvAssessableCriterion);
    const savedSkills = aiStore.ListSkills(application.requestId);
    const missingNiceToHaveCount = Math.max(0, savedSkills.length - cvRubric.length);
    const missingSkills = cvRubric.length === 0
      ? savedSkills
      : savedSkills.filter((skill) => skill.category === 'NICE_TO_HAVE').slice(0, missingNiceToHaveCount);
    const assessmentRubric = [...cvRubric, ...missingSkills.map((skill) => Object.assign({}, skill, { assessmentScope: 'CV' }))];
    if (!assessmentRubric.length || !assessmentRubric.some((criterion) => criterion.category === 'MUST_HAVE')) {
      applicationStore.SetManualReview(job, 'The vacancy has no must-have CV skills available for a valid score.');
      return;
    }

    LogInfo('Application assessment ' + job.id + ' prepared: ' + assessmentRubric.length + ' criteria will be evaluated. CV text remains redacted locally.');
    try {
      const response = await RunWithProgress('Application assessment ' + job.id + ' for application ' + job.applicationId + ' (attempt ' + job.attempts + ')', () => geminiClient.AssessApplication(redaction.text, assessmentRubric));
      const assessment = ValidateApplicationAssessment(response, redaction.text, assessmentRubric);
      const scores = CalculateApplicationScore(assessmentRubric, assessment.judgements);
      applicationStore.SaveAssessment(job, assessment.profile, scores.judgements, scores);
      logger.LogInfo('Anonymous CV assessment completed for application ' + job.applicationId + '.');
    } catch (error) {
      const message = ErrorMessage(error, 'Application assessment failed.');
      if (IsStopped) { applicationStore.RetryAssessment(job, message); return; }
      if (error.unusableResponse) {
        applicationStore.SetManualReview(job, 'The AI could not return verifiable CV evidence; manual review is required.');
        logger.LogWarn('Application ' + job.applicationId + ' was sent for manual review because AI evidence could not be verified.');
        return;
      }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        applicationStore.RetryAssessment(job, message);
        await WaitForRetry(error, job.attempts, 'Application assessment ' + job.id);
      } else {
        applicationStore.FailAssessment(job, message);
        logger.LogError('Application assessment ' + job.id + ' failed: ' + message);
      }
    }
  }

  async function ProcessOutcomeJob(job) {
    try {
      const draft = await RunWithProgress('AI outcome draft ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftOutcomeMessage({ outcome: job.outcome, jobTitle: job.jobTitle }));
      outcomeStore.SaveDraft(job.id, draft.subject, draft.body);
      logger.LogInfo('AI outcome draft ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      const message = ErrorMessage(error, 'Outcome draft generation failed.');
      if (IsStopped) { outcomeStore.RetryDraft(job.id, message); return; }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        outcomeStore.RetryDraft(job.id, message);
        await WaitForRetry(error, job.attempts, 'AI outcome draft ' + job.id);
      } else {
        outcomeStore.FailDraft(job.id, message);
        logger.LogError('AI outcome draft ' + job.id + ' failed: ' + message);
      }
    }
  }

  async function ProcessQuestionPackJob(job) {
    try {
      const questions = await RunWithProgress('AI question pack ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftQuestionPack({ jobTitle: job.jobTitle, level: job.seniority, gaps: job.gaps }));
      questionPackStore.SaveDraft(job.id, questions);
      logger.LogInfo('AI question pack ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      const message = ErrorMessage(error, 'Question pack generation failed.');
      if (IsStopped) { questionPackStore.RetryDraft(job.id, message); return; }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        questionPackStore.RetryDraft(job.id, message);
        await WaitForRetry(error, job.attempts, 'AI question pack ' + job.id);
      } else {
        questionPackStore.FailDraft(job.id, message);
        logger.LogError('AI question pack ' + job.id + ' failed: ' + message);
      }
    }
  }

  async function ProcessInterviewSummaryJob(job) {
    try {
      const prepared = summaryService.PrepareDraft(job.applicationId, job.phasePosition);
      if (!prepared.ok) { summaryStore.FailDraft(job.id, SummaryFailureMessages.PHASE_NOT_READY); return; }
      const draft = await RunWithProgress('AI interview summary ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftInterviewSummary(prepared.input, prepared.possibleBranches));
      if (!summaryService.CheckSuggestedBranchIsPossible(job.applicationId, job.phasePosition, draft.suggestedBranch)) {
        summaryStore.FailDraft(job.id, SummaryFailureMessages.BRANCH_NOT_POSSIBLE);
        logger.LogWarn('AI interview summary ' + job.id + ' suggested a next step that does not fit the phases that are left.');
        return;
      }
      summaryStore.SaveDraft(job.id, Object.assign({}, draft, { inputFingerprint: prepared.inputFingerprint }));
      logger.LogInfo('AI interview summary ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      const message = ErrorMessage(error, 'Interview summary generation failed.');
      if (IsStopped) { summaryStore.RetryDraft(job.id, message); return; }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        summaryStore.RetryDraft(job.id, message);
        await WaitForRetry(error, job.attempts, 'AI interview summary ' + job.id);
      } else {
        summaryStore.FailDraft(job.id, message);
        logger.LogError('AI interview summary ' + job.id + ' failed: ' + message);
      }
    }
  }

  async function ProcessRubricJob(job) {
    try {
      const request = requestStore.FindById(job.requestId);
      if (!request) throw new Error('The job requisition no longer exists.');
      const drafts = await RunWithProgress('AI rubric draft for requisition ' + job.requestId + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftRubricDescriptions({ jobTitle: request.jobTitle, level: request.seniority, rows: job.rows }));
      drafts.forEach((draft) => {
        if (draft.descriptions) vacancyStore.SaveRubricDraft(draft.id, job.rows.find((row) => row.id === draft.id).name, draft.descriptions);
        else vacancyStore.FailRubricDraft(draft.id);
      });
      logger.LogInfo('AI rubric draft finished for requisition ' + job.requestId + '.');
    } catch (error) {
      if (IsStopped) { job.rows.forEach((row) => vacancyStore.RetryRubricDraft(row.id)); return; }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        job.rows.forEach((row) => vacancyStore.RetryRubricDraft(row.id));
        await WaitForRetry(error, job.attempts, 'AI rubric draft for requisition ' + job.requestId);
      } else {
        job.rows.forEach((row) => vacancyStore.FailRubricDraft(row.id));
        logger.LogError('AI rubric draft for requisition ' + job.requestId + ' failed: ' + ErrorMessage(error, 'Rubric drafting failed.'));
      }
    }
  }

  async function RunWorker() {
    if (IsRunning || IsStopped) return;
    IsRunning = true;
    LogInfo('AI worker is active; checking persistent AI queues.');
    LogAssessmentQueueStats('Current queue status — ');
    try {
      while (!IsStopped) {
        const job = aiStore.ClaimNext();
        if (job) { HasLoggedIdle = false; await ProcessJob(job); continue; }
        const advertJob = vacancyStore && vacancyStore.ClaimAdvertJob();
        if (advertJob) { HasLoggedIdle = false; await ProcessAdvertJob(advertJob); continue; }
        const rubricJob = vacancyStore && vacancyStore.ClaimRubricDrafts && vacancyStore.ClaimRubricDrafts();
        if (rubricJob) { HasLoggedIdle = false; await ProcessRubricJob(rubricJob); continue; }
        const applicationJob = applicationStore && applicationStore.ClaimNextAssessment();
        if (applicationJob) { HasLoggedIdle = false; await ProcessApplicationJob(applicationJob); continue; }
        const outcomeJob = outcomeStore && outcomeStore.ClaimNextDraft();
        if (outcomeJob) { HasLoggedIdle = false; await ProcessOutcomeJob(outcomeJob); continue; }
        const questionPackJob = questionPackStore && questionPackStore.ClaimNextDraft();
        if (questionPackJob) { HasLoggedIdle = false; await ProcessQuestionPackJob(questionPackJob); continue; }
        const summaryJob = summaryStore && summaryStore.ClaimNextDraft();
        if (summaryJob) { HasLoggedIdle = false; await ProcessInterviewSummaryJob(summaryJob); continue; }
        LogQueueIdle();
        break;
      }
    } finally { IsRunning = false; }
  }

  function Wake() {
    setImmediate(() => RunWorker().catch((error) => logger.LogError('AI worker stopped unexpectedly: ' + ErrorMessage(error, 'Unknown worker error.'))));
  }

  function Enqueue(requestId, requestedBy, jobType) {
    const jobId = jobType === 'DRAFT_ADVERT' ? vacancyStore.EnqueueAdvert(requestId, requestedBy) : aiStore.Enqueue(requestId, requestedBy, jobType);
    Wake();
    return jobId;
  }

  function Start() {
    LogInfo('Starting persistent AI background worker.');
    LogAssessmentQueueStats('Recovered queue status — ');
    Wake();
  }

  function GetStatus() {
    return { isRunning: IsRunning, isStopped: IsStopped, currentJob: CurrentJobLabel };
  }

  async function Stop() {
    IsStopped = true;
    if (PendingWait) {
      clearTimeout(PendingWait.timer);
      const resolve = PendingWait.resolve;
      PendingWait = null;
      resolve();
    }
    while (IsRunning) await new Promise((resolve) => setTimeout(resolve, 25));
  }

  return { Enqueue, Wake, Start, Stop, RunWorker, GetStatus };
}

module.exports = { CreateSkillJobQueue };
