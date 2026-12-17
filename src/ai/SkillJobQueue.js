'use strict';

const { RedactCvText } = require('../applications/ApplicationRedaction');
const { ValidateApplicationAssessment } = require('../applications/ApplicationAssessment');
const { CalculateApplicationScore, IsCvAssessableCriterion } = require('../applications/ApplicationScoring');
const { CvFailureCategories, DescribeCvFailureForHr } = require('../applications/CvExtractionErrors');
const { SummaryFailureMessages } = require('../config/SummaryRules');
const { ClassifyFailure, CalculateRetryDelayMs, ErrorCategories, ScrubSecrets } = require('./GeminiErrorClassifier');

// An answer the AI gave but that failed validation is retried this many times in total before the job fails (or,
// for a CV, before a person is asked to read it). A single malformed answer should not end a job.
const MaximumInvalidResponseAttempts = 2;
const ProgressIntervalMs = 15000;
const LargestTimerDelayMs = 2147483647;

// I have no schedule store in unit tests that build a queue by hand. This stand-in records nothing, so a retry is
// immediately eligible, which is the old behaviour. The real server always passes the persistent schedule.
const NullJobSchedule = Object.freeze({
  Defer() {}, RecordFailure() {}, MarkClaimed() {}, GetEarliestDeferralMs() { return null; }, CountDeferred() { return 0; }, ListDeferred() { return []; },
});

// One worker drains every existing AI queue. A job that must wait for its next attempt is parked in the persistent
// retry schedule and the worker moves straight on to other jobs, so one provider problem never blocks everyone.
// Queues are visited in rotation (fair), and inside a queue the oldest eligible job goes first (FIFO).
function CreateSkillJobQueue({ aiStore, requestStore, vacancyStore, applicationStore, outcomeStore, questionPackStore, summaryStore, summaryService, geminiClient, logger, retryDelays, retryPolicy, jobSchedule, cvExtractionStore, cvProcessor }) {
  const Schedule = jobSchedule || NullJobSchedule;
  const ExplicitDelays = Array.isArray(retryDelays) && retryDelays.length ? retryDelays : null;
  const Policy = retryPolicy || {};
  // Maximum attempts counts the first try. With injected test delays it is one more than the number of delays.
  const MaximumAttempts = ExplicitDelays ? ExplicitDelays.length + 1 : (Number.isInteger(Policy.maxAttempts) ? Policy.maxAttempts : 6);
  const RetryBaseMs = Number.isFinite(Policy.baseMs) ? Policy.baseMs : 15000;
  const RetryMaxMs = Number.isFinite(Policy.maxMs) ? Policy.maxMs : 900000;
  let IsRunning = false;
  let IsStopped = false;
  let WakeTimer = null;
  let CurrentJobLabel = null;
  let HasLoggedIdle = false;

  function LogInfo(message) {
    if (logger && typeof logger.LogInfo === 'function') logger.LogInfo(message);
  }

  function LogWarn(message) {
    if (logger && typeof logger.LogWarn === 'function') logger.LogWarn(message);
  }

  function LogError(message) {
    if (logger && typeof logger.LogError === 'function') logger.LogError(message);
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
    const waiting = Schedule.CountDeferred();
    LogInfo('AI worker is idle; ' + (waiting ? waiting + ' job(s) are waiting for a scheduled retry.' : 'no queued AI jobs were found.'));
    LogAssessmentQueueStats('Queue status — ');
  }

  // Keys and anything key-shaped are removed before a message is logged or stored.
  function ErrorMessage(error, fallback) {
    return error && error.message ? ScrubSecrets(error.message).slice(0, 300) : fallback;
  }

  // This timer is awaited by RunUntilSettled, so it must keep the event loop alive. (An unref()ed timer here is
  // exactly what made the old retry tests end early with "Promise resolution is still pending".)
  function Sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, milliseconds)));
  }

  // I park a retryable job: its row goes back to QUEUED in its own table, and the shared schedule records when it
  // may run again. The worker does NOT wait; it carries on with other jobs.
  function ScheduleRetry({ queueName, jobKey, job, error, label, message, errorCode, retry }) {
    const delayMs = CalculateRetryDelayMs({ error, attempt: job.attempts, baseMs: RetryBaseMs, maxMs: RetryMaxMs, explicitDelays: ExplicitDelays });
    Schedule.Defer({ queueName, jobId: jobKey, nextAttemptAtMs: Date.now() + delayMs, attempt: job.attempts, errorCode, message, status: error && error.status });
    retry(message);
    LogWarn(label + ' failed (' + errorCode + '); attempt ' + job.attempts + ' of ' + MaximumAttempts + '. Retry scheduled in ' +
      Math.ceil(delayMs / 1000) + 's. Other jobs keep running.');
  }

  // One failure policy for every kind of job, so provider outages cannot make one feature behave differently
  // from another. A temporary provider problem is retried later with backoff; an unusable AI answer is retried
  // once more; a configuration, key or request problem is not retried at all, because repeating it only wastes quota.
  function HandleFailure({ queueName, jobKey, job, error, label, fallbackMessage, retry, fail }) {
    const message = ErrorMessage(error, fallbackMessage);
    const classification = ClassifyFailure(error);
    if (IsStopped) { retry(message); return; }
    const isInvalidResponse = classification.category === ErrorCategories.INVALID_RESPONSE;
    const attemptsAllowed = isInvalidResponse ? Math.min(MaximumInvalidResponseAttempts, MaximumAttempts) : MaximumAttempts;
    if ((classification.retryable || isInvalidResponse) && job.attempts < attemptsAllowed) {
      ScheduleRetry({ queueName, jobKey, job, error, label, message, errorCode: classification.errorCode, retry });
      return;
    }
    Schedule.RecordFailure({ queueName, jobId: jobKey, attempt: job.attempts, errorCode: classification.errorCode, message, status: error && error.status });
    fail(message);
    const reason = classification.retryable || isInvalidResponse ? 'it ran out of attempts' : 'the problem is not temporary';
    LogError(label + ' failed (' + classification.errorCode + ') and will not be retried automatically because ' + reason + ': ' + message);
  }

  // I process one claimed skill job; the queue row records each attempt before the provider is called.
  async function ProcessJob(job) {
    const request = requestStore.FindById(job.requestId);
    if (!request) { aiStore.FailJob(job.id, 'The job requisition no longer exists.'); return; }
    try {
      const skills = await RunWithProgress('AI skill job ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.GenerateSkills(request.jobDescription, request.jobTitle));
      aiStore.SaveGeneratedSkills(job, skills);
      LogInfo('AI skill job ' + job.id + ' completed for requisition ' + job.requestId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'AI_SKILLS', jobKey: job.id, job, error, label: 'AI skill job ' + job.id, fallbackMessage: 'AI skill generation failed.',
        retry: (message) => aiStore.RetryJob(job.id, message), fail: (message) => aiStore.FailJob(job.id, message) });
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
      LogInfo('AI advert job ' + job.id + ' completed for requisition ' + job.requestId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'ADVERT', jobKey: job.id, job, error, label: 'AI advert job ' + job.id, fallbackMessage: 'AI advert generation failed.',
        retry: (message) => vacancyStore.RetryAdvertJob(job.id, message), fail: (message) => vacancyStore.FailAdvertJob(job.id, message) });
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
    if (cvExtractionStore) cvExtractionStore.RecordAnonymisation(job.applicationId, redaction.ok ? 'REDACTED' : 'MANUAL_REVIEW');
    if (!redaction.ok) {
      applicationStore.SetManualReview(job, redaction.reason);
      LogWarn('Application ' + job.applicationId + ' was sent for manual review because local CV redaction was not safe.');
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
    const label = 'Application assessment ' + job.id;
    try {
      const response = await RunWithProgress('Application assessment ' + job.id + ' for application ' + job.applicationId + ' (attempt ' + job.attempts + ')', () => geminiClient.AssessApplication(redaction.text, assessmentRubric));
      const assessment = ValidateApplicationAssessment(response, redaction.text, assessmentRubric);
      const scores = CalculateApplicationScore(assessmentRubric, assessment.judgements);
      applicationStore.SaveAssessment(job, assessment.profile, scores.judgements, scores);
      LogInfo('Anonymous CV assessment completed for application ' + job.applicationId + '.');
    } catch (error) {
      const message = ErrorMessage(error, 'Application assessment failed.');
      if (IsStopped) { applicationStore.RetryAssessment(job, message); return; }
      // The model answered, but not with verifiable evidence. Nothing incomplete is ever saved as an assessment.
      // I try once more (models can produce a malformed answer once), then ask a person to read the CV.
      if (error.unusableResponse) {
        if (job.attempts < MaximumInvalidResponseAttempts) {
          ScheduleRetry({ queueName: 'APPLICATION', jobKey: job.id, job, error, label, message, errorCode: ErrorCategories.INVALID_RESPONSE,
            retry: (retryMessage) => applicationStore.RetryAssessment(job, retryMessage) });
          return;
        }
        Schedule.RecordFailure({ queueName: 'APPLICATION', jobId: job.id, attempt: job.attempts, errorCode: ErrorCategories.INVALID_RESPONSE, message });
        applicationStore.SetManualReview(job, 'The AI could not return verifiable CV evidence; manual review is required.');
        LogWarn('Application ' + job.applicationId + ' was sent for manual review because AI evidence could not be verified.');
        return;
      }
      HandleFailure({ queueName: 'APPLICATION', jobKey: job.id, job, error, label, fallbackMessage: 'Application assessment failed.',
        retry: (retryMessage) => applicationStore.RetryAssessment(job, retryMessage), fail: (failMessage) => applicationStore.FailAssessment(job, failMessage) });
    }
  }

  // I read one stored CV (PDF text layer, OCR for scanned pages, or DOCX) away from the upload request. A clean
  // result queues the AI assessment; anything else sends the CV to a person with the specific reason. Only the
  // temporary OCR problems are retried, a few times, and then a person reads the CV.
  const MaximumExtractionAttempts = 3;
  const ExtractionRetryBaseMs = Number.isFinite(Policy.extractionRetryBaseMs) ? Policy.extractionRetryBaseMs : 30000;

  async function ProcessExtractionJob(job) {
    const label = 'CV extraction for application ' + job.applicationId;
    LogInfo(label + ' claimed (attempt ' + job.attempts + ').');
    const file = cvExtractionStore.FindFile(job.applicationId);
    if (!file || file.cvRetentionDeletedAt || !file.storagePath) {
      cvExtractionStore.SendToManualReview(job, { category: CvFailureCategories.CV_EXPIRED, reason: DescribeCvFailureForHr(CvFailureCategories.CV_EXPIRED) });
      return;
    }
    try {
      const result = await RunWithProgress(label + ' (attempt ' + job.attempts + ')', () => cvProcessor.ProcessCvDocument({ filePath: file.storagePath, mimeType: file.mimeType }));
      const reviewFindings = (result.securityFindings || []).filter((item) => item.severity === 'REVIEW');
      if (reviewFindings.length) {
        const reasons = [...new Set(reviewFindings.map((item) => item.detail))];
        cvExtractionStore.SendToManualReview(job, { category: CvFailureCategories.SECURITY_REVIEW, reason: DescribeCvFailureForHr(CvFailureCategories.SECURITY_REVIEW, { reasons }),
          text: result.text, diagnostics: result.diagnostics, securityFindings: result.securityFindings });
        LogWarn(label + ' was flagged (' + reviewFindings.map((item) => item.type).join(', ') + '); no AI assessment was queued.');
        return;
      }
      if (result.failureCategory) {
        cvExtractionStore.SendToManualReview(job, { category: result.failureCategory, reason: DescribeCvFailureForHr(result.failureCategory, result.failureDetails), text: result.text, diagnostics: result.diagnostics, securityFindings: result.securityFindings });
        LogWarn(label + ' found no usable text (' + result.failureCategory + '); a person needs to read it.');
        return;
      }
      const saved = cvExtractionStore.CompleteExtraction(job, result);
      if (!saved.ok) {
        cvExtractionStore.SendToManualReview(job, { category: CvFailureCategories.CV_EXPIRED, reason: DescribeCvFailureForHr(CvFailureCategories.CV_EXPIRED), diagnostics: result.diagnostics });
        return;
      }
      LogInfo(label + ' finished: ' + result.diagnostics.totalCharacters + ' characters, ' + result.diagnostics.ocrPages + ' page(s) read by OCR. The assessment is queued.');
    } catch (error) {
      const category = error && error.cvCategory ? error.cvCategory : CvFailureCategories.INTERNAL_ERROR;
      const message = ErrorMessage(error, 'CV extraction failed.');
      if (IsStopped) { cvExtractionStore.RequeueExtraction(job, category, message); return; }
      if (error && error.retryable && job.attempts < MaximumExtractionAttempts) {
        const delayMs = ExtractionRetryBaseMs * Math.pow(2, job.attempts - 1);
        Schedule.Defer({ queueName: 'CV_EXTRACTION', jobId: job.applicationId, nextAttemptAtMs: Date.now() + delayMs, attempt: job.attempts, errorCode: category, message });
        cvExtractionStore.RequeueExtraction(job, category, message);
        LogWarn(label + ' failed (' + category + '); attempt ' + job.attempts + ' of ' + MaximumExtractionAttempts + '. Retry scheduled in ' + Math.ceil(delayMs / 1000) + 's. Other jobs keep running.');
        return;
      }
      Schedule.RecordFailure({ queueName: 'CV_EXTRACTION', jobId: job.applicationId, attempt: job.attempts, errorCode: category, message });
      cvExtractionStore.SendToManualReview(job, { category, reason: DescribeCvFailureForHr(category, error && error.cvDetails), diagnostics: error && error.cvDiagnostics });
      LogWarn(label + ' could not be completed (' + category + '). A person needs to read this CV.');
    }
  }

  async function ProcessOutcomeJob(job) {
    try {
      const draft = await RunWithProgress('AI outcome draft ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftOutcomeMessage({ outcome: job.outcome, jobTitle: job.jobTitle }));
      outcomeStore.SaveDraft(job.id, draft.subject, draft.body);
      LogInfo('AI outcome draft ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'OUTCOME', jobKey: job.id, job, error, label: 'AI outcome draft ' + job.id, fallbackMessage: 'Outcome draft generation failed.',
        retry: (message) => outcomeStore.RetryDraft(job.id, message), fail: (message) => outcomeStore.FailDraft(job.id, message) });
    }
  }

  async function ProcessQuestionPackJob(job) {
    try {
      const questions = await RunWithProgress('AI question pack ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftQuestionPack({ jobTitle: job.jobTitle, level: job.seniority, gaps: job.gaps }));
      questionPackStore.SaveDraft(job.id, questions);
      LogInfo('AI question pack ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'QUESTION_PACK', jobKey: job.id, job, error, label: 'AI question pack ' + job.id, fallbackMessage: 'Question pack generation failed.',
        retry: (message) => questionPackStore.RetryDraft(job.id, message), fail: (message) => questionPackStore.FailDraft(job.id, message) });
    }
  }

  async function ProcessInterviewSummaryJob(job) {
    try {
      const prepared = summaryService.PrepareDraft(job.applicationId, job.phasePosition);
      if (!prepared.ok) { summaryStore.FailDraft(job.id, SummaryFailureMessages.PHASE_NOT_READY); return; }
      const draft = await RunWithProgress('AI interview summary ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftInterviewSummary(prepared.input, prepared.possibleBranches));
      if (!summaryService.CheckSuggestedBranchIsPossible(job.applicationId, job.phasePosition, draft.suggestedBranch)) {
        summaryStore.FailDraft(job.id, SummaryFailureMessages.BRANCH_NOT_POSSIBLE);
        LogWarn('AI interview summary ' + job.id + ' suggested a next step that does not fit the phases that are left.');
        return;
      }
      summaryStore.SaveDraft(job.id, Object.assign({}, draft, { inputFingerprint: prepared.inputFingerprint }));
      LogInfo('AI interview summary ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'SUMMARY', jobKey: job.id, job, error, label: 'AI interview summary ' + job.id, fallbackMessage: 'Interview summary generation failed.',
        retry: (message) => summaryStore.RetryDraft(job.id, message), fail: (message) => summaryStore.FailDraft(job.id, message) });
    }
  }

  // A rubric job covers every draft row of one requisition, so its schedule key is the requisition id.
  async function ProcessRubricJob(job) {
    try {
      const request = requestStore.FindById(job.requestId);
      if (!request) throw new Error('The job requisition no longer exists.');
      const drafts = await RunWithProgress('AI rubric draft for requisition ' + job.requestId + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftRubricDescriptions({ jobTitle: request.jobTitle, level: request.seniority, rows: job.rows }));
      drafts.forEach((draft) => {
        if (draft.descriptions) vacancyStore.SaveRubricDraft(draft.id, job.rows.find((row) => row.id === draft.id).name, draft.descriptions);
        else vacancyStore.FailRubricDraft(draft.id);
      });
      LogInfo('AI rubric draft finished for requisition ' + job.requestId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'RUBRIC', jobKey: job.requestId, job, error, label: 'AI rubric draft for requisition ' + job.requestId, fallbackMessage: 'Rubric drafting failed.',
        retry: () => job.rows.forEach((row) => vacancyStore.RetryRubricDraft(row.id)), fail: () => job.rows.forEach((row) => vacancyStore.FailRubricDraft(row.id)) });
    }
  }

  // Each queue says how to claim its next ELIGIBLE job (the stores skip jobs still waiting for a retry), how to
  // process it, and how to fail it if processing throws something unexpected.
  const Queues = [
    { name: 'AI_SKILLS', claim: () => aiStore.ClaimNext(), key: (job) => job.id, process: ProcessJob, fail: (job, message) => aiStore.FailJob(job.id, message) },
    { name: 'ADVERT', claim: () => vacancyStore && vacancyStore.ClaimAdvertJob(), key: (job) => job.id, process: ProcessAdvertJob, fail: (job, message) => vacancyStore.FailAdvertJob(job.id, message) },
    { name: 'RUBRIC', claim: () => vacancyStore && vacancyStore.ClaimRubricDrafts && vacancyStore.ClaimRubricDrafts(), key: (job) => job.requestId, process: ProcessRubricJob, fail: (job) => job.rows.forEach((row) => vacancyStore.FailRubricDraft(row.id)) },
    { name: 'CV_EXTRACTION', claim: () => cvExtractionStore && cvProcessor && cvExtractionStore.ClaimNextExtraction(), key: (job) => job.applicationId, process: ProcessExtractionJob,
      fail: (job, message) => cvExtractionStore.SendToManualReview(job, { category: CvFailureCategories.INTERNAL_ERROR, reason: DescribeCvFailureForHr(CvFailureCategories.INTERNAL_ERROR) }) },
    { name: 'APPLICATION', claim: () => applicationStore && applicationStore.ClaimNextAssessment(), key: (job) => job.id, process: ProcessApplicationJob, fail: (job, message) => applicationStore.FailAssessment(job, message) },
    { name: 'OUTCOME', claim: () => outcomeStore && outcomeStore.ClaimNextDraft(), key: (job) => job.id, process: ProcessOutcomeJob, fail: (job, message) => outcomeStore.FailDraft(job.id, message) },
    { name: 'QUESTION_PACK', claim: () => questionPackStore && questionPackStore.ClaimNextDraft(), key: (job) => job.id, process: ProcessQuestionPackJob, fail: (job, message) => questionPackStore.FailDraft(job.id, message) },
    { name: 'SUMMARY', claim: () => summaryStore && summaryStore.ClaimNextDraft(), key: (job) => job.id, process: ProcessInterviewSummaryJob, fail: (job, message) => summaryStore.FailDraft(job.id, message) },
  ];
  let NextQueueIndex = 0;

  // I never let one unexpected exception leave a job stuck in RUNNING or stop the worker for everyone else.
  async function ProcessSafely(queue, job) {
    try {
      await queue.process(job);
    } catch (error) {
      const message = 'Unexpected internal error: ' + ErrorMessage(error, 'unknown error.');
      LogError('AI job in queue ' + queue.name + ' stopped unexpectedly. ' + message);
      try {
        Schedule.RecordFailure({ queueName: queue.name, jobId: queue.key(job), attempt: job.attempts, errorCode: 'INTERNAL_ERROR', message });
        queue.fail(job, message);
      } catch (secondError) {
        LogError('Could not mark the failed AI job: ' + ErrorMessage(secondError, 'unknown error.'));
      }
    }
  }

  // After a run, I wake the worker again exactly when the soonest scheduled retry becomes due.
  function ScheduleNextWake() {
    if (WakeTimer) { clearTimeout(WakeTimer); WakeTimer = null; }
    if (IsStopped) return;
    const nextAtMs = Schedule.GetEarliestDeferralMs();
    if (nextAtMs === null) return;
    const delayMs = Math.min(LargestTimerDelayMs, Math.max(50, nextAtMs - Date.now() + 25));
    WakeTimer = setTimeout(() => { WakeTimer = null; Wake(); }, delayMs);
    if (typeof WakeTimer.unref === 'function') WakeTimer.unref();
  }

  async function RunWorker() {
    if (IsRunning || IsStopped) return;
    IsRunning = true;
    LogInfo('AI worker is active; checking persistent AI queues.');
    LogAssessmentQueueStats('Current queue status — ');
    try {
      while (!IsStopped) {
        let didWork = false;
        for (let step = 0; step < Queues.length; step += 1) {
          const index = (NextQueueIndex + step) % Queues.length;
          const queue = Queues[index];
          const job = queue.claim();
          if (!job) continue;
          Schedule.MarkClaimed(queue.name, queue.key(job));
          HasLoggedIdle = false;
          NextQueueIndex = (index + 1) % Queues.length;
          await ProcessSafely(queue, job);
          didWork = true;
          break;
        }
        if (!didWork) { LogQueueIdle(); break; }
      }
    } finally {
      IsRunning = false;
      ScheduleNextWake();
    }
  }

  function Wake() {
    setImmediate(() => RunWorker().catch((error) => LogError('AI worker stopped unexpectedly: ' + ErrorMessage(error, 'Unknown worker error.'))));
  }

  // I keep running until nothing is eligible AND nothing is scheduled (or the time limit passes). The server never
  // needs this because the wake timer does the same job; tests and shutdown tooling use it to settle a queue.
  async function RunUntilSettled(maxWaitMs = 10000) {
    const deadline = Date.now() + maxWaitMs;
    while (!IsStopped) {
      await RunWorker();
      const nextAtMs = Schedule.GetEarliestDeferralMs();
      if (nextAtMs === null || Date.now() >= deadline) break;
      await Sleep(Math.min(nextAtMs - Date.now() + 10, deadline - Date.now()));
    }
  }

  function Enqueue(requestId, requestedBy, jobType) {
    const jobId = jobType === 'DRAFT_ADVERT' ? vacancyStore.EnqueueAdvert(requestId, requestedBy) : aiStore.Enqueue(requestId, requestedBy, jobType);
    Wake();
    return jobId;
  }

  function Start() {
    LogInfo('Starting persistent AI background worker.');
    if (Schedule === NullJobSchedule) LogWarn('No persistent retry schedule was supplied; failed jobs will be retried immediately.');
    LogAssessmentQueueStats('Recovered queue status — ');
    Wake();
  }

  function GetStatus() {
    return { isRunning: IsRunning, isStopped: IsStopped, currentJob: CurrentJobLabel, waitingForRetry: Schedule.CountDeferred() };
  }

  // Counts, codes and timings only. No CV text, names, prompts or keys ever appear here.
  function GetDiagnostics() {
    return {
      worker: GetStatus(),
      retryPolicy: { maximumAttempts: MaximumAttempts, baseMs: RetryBaseMs, maxMs: RetryMaxMs },
      waitingJobs: Schedule.ListDeferred(25).map((item) => ({
        queue: item.queueName, jobId: item.jobId, retryAt: new Date(item.nextAttemptAtMs).toISOString(), lastErrorCode: item.lastErrorCode,
      })),
      models: geminiClient && typeof geminiClient.GetModelHealth === 'function' ? geminiClient.GetModelHealth() : [],
    };
  }

  async function Stop() {
    IsStopped = true;
    if (WakeTimer) { clearTimeout(WakeTimer); WakeTimer = null; }
    while (IsRunning) await new Promise((resolve) => setTimeout(resolve, 25));
  }

  return { Enqueue, Wake, Start, Stop, RunWorker, RunUntilSettled, GetStatus, GetDiagnostics };
}

module.exports = { CreateSkillJobQueue };
