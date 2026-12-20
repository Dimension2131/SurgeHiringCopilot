'use strict';

const { RedactCvText } = require('../applications/ApplicationRedaction');
const { ValidateApplicationAssessment } = require('../applications/ApplicationAssessment');
const { CalculateApplicationScore, IsCvAssessableCriterion } = require('../applications/ApplicationScoring');
const { CvFailureCategories, DescribeCvFailureForHr } = require('../applications/CvExtractionErrors');
const { SummaryFailureMessages } = require('../config/SummaryRules');
const { ClassifyFailure, CalculateRetryDelayMs, ErrorCategories, ScrubSecrets } = require('./GeminiErrorClassifier');

const MaximumInvalidResponseAttempts = 2;
// Problems on the provider's side (busy, rate-limited, offline, slow). These say nothing about the job itself,
// so they never use up the normal attempt budget; the queue just keeps waiting, with growing gaps, until the time limit.
const TransientCategories = new Set([
  ErrorCategories.PROVIDER_CAPACITY, ErrorCategories.PROVIDER_ERROR, ErrorCategories.QUOTA_RATE, ErrorCategories.QUOTA_DAILY,
  ErrorCategories.TIMEOUT, ErrorCategories.NETWORK, ErrorCategories.TASK_BUDGET,
]);
const ProgressIntervalMs = 15000;
const LargestTimerDelayMs = 2147483647;

const NullJobSchedule = Object.freeze({
  Defer() {}, RecordFailure() {}, MarkClaimed() {}, GetEarliestDeferralMs() { return null; }, CountDeferred() { return 0; }, ListDeferred() { return []; },
});

function CreateSkillJobQueue({ aiStore, requestStore, vacancyStore, applicationStore, outcomeStore, questionPackStore, summaryStore, summaryService, geminiClient, logger, retryDelays, retryPolicy, jobSchedule, cvExtractionStore, cvProcessor, operationProgressService }) {
  const Schedule = jobSchedule || NullJobSchedule;
  const ExplicitDelays = Array.isArray(retryDelays) && retryDelays.length ? retryDelays : null;
  const Policy = retryPolicy || {};
  const MaximumAttempts = ExplicitDelays ? ExplicitDelays.length + 1 : (Number.isInteger(Policy.maxAttempts) ? Policy.maxAttempts : 6);
  const RetryBaseMs = Number.isFinite(Policy.baseMs) ? Policy.baseMs : 15000;
  const RetryMaxMs = Number.isFinite(Policy.maxMs) ? Policy.maxMs : 900000;
  const WorkerConcurrency = Number.isInteger(Policy.concurrency) ? Math.max(1, Math.min(4, Policy.concurrency)) : 1;
  const ReservedInteractiveSlots = Math.max(0, Math.min(WorkerConcurrency - 1, Number.isInteger(Policy.reservedInteractiveSlots) ? Policy.reservedInteractiveSlots : 1));
  const TransientGiveUpMs = Number.isFinite(Policy.transientGiveUpMs) ? Policy.transientGiveUpMs : 6 * 60 * 60 * 1000;
  const PinAssessmentModel = Policy.pinAssessmentModel === true;
  const BatchQueueNames = new Set(['RUBRIC', 'CV_EXTRACTION', 'APPLICATION', 'QUESTION_PACK']);
  const ActiveJobs = new Map();
  const ActiveJobKeys = new Set();
  let IsDispatching = false;
  let IsRunning = false;
  let IsStopped = false;
  let WakeTimer = null;
  const CurrentJobLabels = new Set();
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

  function CreateProgress(operationType, subjectType, subjectId, ownerId = null) {
    if (!operationProgressService) return null;
    try { return operationProgressService.Create({ operationType, subjectType, subjectId, ownerId }); }
    catch (error) { LogWarn('Progress record could not be created: ' + error.name); return null; }
  }

  function StartProgress(operationId, stageKey, continuesPreviousAttempt = false) {
    if (!operationId || !operationProgressService) return;
    try { operationProgressService.Start(operationId, { stageKey, continuesPreviousAttempt }); }
    catch (error) { LogWarn('Progress start could not be recorded: ' + error.name); }
  }

  function EnterProgress(operationId, stageKey) {
    if (!operationId || !operationProgressService) return;
    try { operationProgressService.EnterStage(operationId, stageKey); }
    catch (error) { LogWarn('Progress stage could not be recorded: ' + error.name); }
  }

  function SetProgressUnits(operationId, completed, total) {
    if (!operationId || !operationProgressService) return;
    try { operationProgressService.SetUnits(operationId, completed, total); }
    catch (error) { LogWarn('Progress units could not be recorded: ' + error.name); }
  }

  function CompleteProgress(operationId) {
    if (!operationId || !operationProgressService) return;
    try { operationProgressService.Complete(operationId); }
    catch (error) { LogWarn('Progress completion could not be recorded: ' + error.name); }
  }

  function ManualReviewProgress(operationId, errorCode) {
    if (!operationId || !operationProgressService) return;
    try { operationProgressService.SendToManualReview(operationId, errorCode); }
    catch (error) { LogWarn('Manual-review progress could not be recorded: ' + error.name); }
  }

  function FailProgress(operationId, errorCode) {
    if (!operationId || !operationProgressService) return;
    try { operationProgressService.Fail(operationId, errorCode); }
    catch (error) { LogWarn('Progress failure could not be recorded: ' + error.name); }
  }

  function RetryProgress(operationId, errorCode, nextAttemptAtMs) {
    if (!operationId || !operationProgressService) return;
    try { operationProgressService.ScheduleRetry(operationId, { errorCode, nextRetryAtMs: nextAttemptAtMs }); }
    catch (error) { LogWarn('Retry progress could not be recorded: ' + error.name); }
  }

  function HandOffProgress(operationId) {
    if (!operationId || !operationProgressService) return;
    try { operationProgressService.HandOff(operationId); }
    catch (error) { LogWarn('Progress hand-off could not be recorded: ' + error.name); }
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

  async function RunWithProgress(label, operation) {
    const startedAt = Date.now();
    CurrentJobLabels.add(label);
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
      CurrentJobLabels.delete(label);
    }
  }

  function LogQueueIdle() {
    if (HasLoggedIdle) return;
    HasLoggedIdle = true;
    const waiting = Schedule.CountDeferred();
    LogInfo('AI worker is idle; ' + (waiting ? waiting + ' job(s) are waiting for a scheduled retry.' : 'no queued AI jobs were found.'));
    LogAssessmentQueueStats('Queue status — ');
  }

  function ErrorMessage(error, fallback) {
    return error && error.message ? ScrubSecrets(error.message).slice(0, 300) : fallback;
  }

  function Sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, milliseconds)));
  }

  // When no persistent schedule is supplied the streak is kept in memory, so waiting is still bounded.
  const MemoryStreaks = new Map();

  function ReadStreak(queueName, jobKey) {
    if (typeof Schedule.GetStreak === 'function') return Schedule.GetStreak(queueName, jobKey);
    return MemoryStreaks.get(queueName + ':' + jobKey) || { count: 0, startedAtMs: 0 };
  }

  function NoteTransientFailure(queueName, jobKey, previous) {
    if (typeof Schedule.GetStreak === 'function') return;
    MemoryStreaks.set(queueName + ':' + jobKey, { count: previous.count + 1, startedAtMs: previous.startedAtMs || Date.now() });
  }

  function ScheduleRetry({ queueName, jobKey, job, error, label, message, errorCode, retry, transient = false }) {
    const preserveAttempt = Boolean(error && error.noProviderAttempt) || transient;
    const effectiveAttempt = preserveAttempt ? Math.max(0, job.attempts - 1) : job.attempts;
    // Transient problems back off by how many times in a row the provider has been unavailable, not by the attempt counter.
    const streak = transient ? ReadStreak(queueName, jobKey) : { count: 0, startedAtMs: 0 };
    const delayMs = error && error.noProviderAttempt && Number.isFinite(error.retryAfterMs)
      ? Math.max(1000, error.retryAfterMs)
      : CalculateRetryDelayMs({ error, attempt: transient ? streak.count + 1 : job.attempts, baseMs: RetryBaseMs, maxMs: RetryMaxMs, explicitDelays: transient ? null : ExplicitDelays });
    const cappedDelayMs = transient ? Math.min(delayMs, Math.max(RetryMaxMs, Number(error && error.retryAfterMs) || 0)) : delayMs;
    const nextAttemptAtMs = Date.now() + cappedDelayMs;
    Schedule.Defer({ queueName, jobId: jobKey, nextAttemptAtMs, attempt: effectiveAttempt, errorCode, message, status: error && error.status, transient });
    if (transient) NoteTransientFailure(queueName, jobKey, streak);
    retry(message, { preserveAttempt });
    const waitedMinutes = transient && streak.startedAtMs ? Math.round((Date.now() - streak.startedAtMs) / 60000) : 0;
    LogWarn(label + (transient ? ' hit a temporary AI provider problem (' + errorCode + '); waiting ' + Math.ceil(cappedDelayMs / 1000) + 's before trying again' + (waitedMinutes ? ' (waiting out the problem for ' + waitedMinutes + ' min so far)' : '') + '. This does not use up an attempt.'
      : preserveAttempt ? ' has no currently available AI provider; no model attempt was consumed.' : ' failed (' + errorCode + '); attempt ' + job.attempts + ' of ' + MaximumAttempts + '.') +
      (transient ? '' : ' Retry scheduled in ' + Math.ceil(cappedDelayMs / 1000) + 's.') + ' Other jobs keep running.');
    return nextAttemptAtMs;
  }

  function HandleFailure({ queueName, jobKey, job, error, label, fallbackMessage, retry, fail, progressId = null }) {
    const message = ErrorMessage(error, fallbackMessage);
    const classification = ClassifyFailure(error);
    if (IsStopped) { retry(message); HandOffProgress(progressId); return; }
    const isInvalidResponse = classification.category === ErrorCategories.INVALID_RESPONSE;
    const attemptsAllowed = isInvalidResponse ? Math.min(MaximumInvalidResponseAttempts, MaximumAttempts) : MaximumAttempts;
    let gaveUpWaiting = false;
    if (classification.retryable && TransientCategories.has(classification.category)) {
      const streak = ReadStreak(queueName, jobKey);
      const waitedMs = streak.startedAtMs ? Date.now() - streak.startedAtMs : 0;
      if (waitedMs < TransientGiveUpMs) {
        const nextAttemptAtMs = ScheduleRetry({ queueName, jobKey, job, error, label, message, errorCode: classification.errorCode, retry, transient: true });
        RetryProgress(progressId, classification.errorCode, nextAttemptAtMs);
        return;
      }
      gaveUpWaiting = true;
      LogError(label + ' has waited ' + Math.round(waitedMs / 60000) + ' minutes for the AI provider to recover; giving up so a person can decide what to do.');
    }
    if (!gaveUpWaiting && error && error.noProviderAttempt) {
      const nextAttemptAtMs = ScheduleRetry({ queueName, jobKey, job, error, label, message, errorCode: classification.errorCode, retry });
      RetryProgress(progressId, classification.errorCode, nextAttemptAtMs);
      return;
    }
    if (!gaveUpWaiting && (classification.retryable || isInvalidResponse) && job.attempts < attemptsAllowed) {
      const nextAttemptAtMs = ScheduleRetry({ queueName, jobKey, job, error, label, message, errorCode: classification.errorCode, retry });
      RetryProgress(progressId, classification.errorCode, nextAttemptAtMs);
      return;
    }
    Schedule.RecordFailure({ queueName, jobId: jobKey, attempt: job.attempts, errorCode: classification.errorCode, message, status: error && error.status });
    fail(message);
    FailProgress(progressId, classification.errorCode);
    const reason = gaveUpWaiting ? 'the AI provider stayed unavailable for too long' : classification.retryable || isInvalidResponse ? 'it ran out of attempts' : 'the problem is not temporary';
    LogError(label + ' failed (' + classification.errorCode + ') and will not be retried automatically because ' + reason + ': ' + message);
  }

  async function ProcessJob(job) {
    const progressId = CreateProgress('SKILLS', 'HIRING_REQUEST', job.requestId, job.requestedBy || null);
    StartProgress(progressId, 'REQUEST_ANALYSIS');
    const request = requestStore.FindById(job.requestId);
    if (!request) {
      aiStore.FailJob(job.id, 'The job requisition no longer exists.');
      FailProgress(progressId, 'REQUEST_NOT_FOUND');
      return;
    }
    try {
      EnterProgress(progressId, 'SKILL_IDENTIFICATION');
      const skills = await RunWithProgress('AI skill job ' + job.id + ' (attempt ' + job.attempts + ')', () =>
        geminiClient.GenerateSkills(request.jobDescription, request.jobTitle, (stageKey) => EnterProgress(progressId, stageKey)));
      EnterProgress(progressId, 'SAVING');
      const saved = aiStore.SaveGeneratedSkills(job, skills);
      if (!saved || saved.ok !== true) throw new Error('The generated skill list could not be confirmed in storage.');
      CompleteProgress(progressId);
      LogInfo('AI skill job ' + job.id + ' completed for requisition ' + job.requestId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'AI_SKILLS', jobKey: job.id, job, error, label: 'AI skill job ' + job.id, fallbackMessage: 'AI skill generation failed.',
        retry: (message, options) => aiStore.RetryJob(job.id, message, options), fail: (message) => aiStore.FailJob(job.id, message), progressId });
    }
  }

  async function ProcessAdvertJob(job) {
    const progressId = CreateProgress('ADVERT', 'HIRING_REQUEST', job.requestId, job.requestedBy || null);
    StartProgress(progressId, 'PREPARING');
    const request = requestStore.FindById(job.requestId);
    if (!request) {
      vacancyStore.FailAdvertJob(job.id, 'The job requisition no longer exists.');
      FailProgress(progressId, 'REQUEST_NOT_FOUND');
      return;
    }
    try {
      const skills = aiStore.ListSkills(job.requestId);
      EnterProgress(progressId, 'AI_GENERATION');
      const advert = await RunWithProgress('AI advert job ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.GenerateAdvert({
        jobTitle: request.jobTitle, seniority: request.seniority, location: request.location,
        workArrangement: request.workArrangement, positions: request.positions,
        jobDescription: request.jobDescription, skills,
      }, (progressText, progressMode) => vacancyStore.UpdateAdvertProgress(job.id, progressText, progressMode),
      (stageKey) => EnterProgress(progressId, stageKey)));
      if (typeof advert !== 'string' || advert.trim().length < 100 || advert.trim().length > 12000) {
        throw new Error('Advert generation returned empty or incomplete text. No draft was saved.');
      }
      EnterProgress(progressId, 'SAVING');
      const savedAdvert = vacancyStore.SaveDraft(job.requestId, advert.trim());
      if (!savedAdvert || typeof savedAdvert.advertText !== 'string' || savedAdvert.advertText.trim().length < 100) {
        throw new Error('The generated advert could not be confirmed in storage. Please retry generation.');
      }
      if (vacancyStore.FinishAdvertJob(job.id) === false) throw new Error('The advert job was no longer waiting to be completed.');
      CompleteProgress(progressId);
      LogInfo('AI advert job ' + job.id + ' completed for requisition ' + job.requestId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'ADVERT', jobKey: job.id, job, error, label: 'AI advert job ' + job.id, fallbackMessage: 'AI advert generation failed.',
        retry: (message, options) => vacancyStore.RetryAdvertJob(job.id, message, options), fail: (message) => vacancyStore.FailAdvertJob(job.id, message), progressId });
    }
  }

  async function ProcessApplicationJob(job) {
    const progressId = CreateProgress('CV_ASSESSMENT', 'APPLICATION', job.applicationId);
    StartProgress(progressId, 'ASSESSMENT_PREPARATION', true);
    LogInfo('Application assessment ' + job.id + ' claimed for application ' + job.applicationId + ' (attempt ' + job.attempts + '). Preparing CV and assessment criteria.');
    const application = applicationStore.FindAssessmentInput(job.applicationId);
    if (!application || application.cvRetentionDeletedAt || !application.cvText) {
      applicationStore.SetManualReview(job, 'The CV text is unavailable; manual review is required.');
      ManualReviewProgress(progressId, 'CV_TEXT_UNAVAILABLE');
      return;
    }

    EnterProgress(progressId, 'ANONYMISING');
    const protectedTerms = [...vacancyStore.ListRubric(application.requestId), ...aiStore.ListSkills(application.requestId)].map((item) => item.name);
    const redaction = RedactCvText(application.cvText, undefined, { protectedTerms, knownNames: [application.submittedName, application.displayName, application.email] });
    if (cvExtractionStore) cvExtractionStore.RecordAnonymisation(job.applicationId, redaction.ok ? 'REDACTED' : 'MANUAL_REVIEW');
    if (!redaction.ok) {
      applicationStore.SetManualReview(job, redaction.reason);
      ManualReviewProgress(progressId, 'ANONYMISATION_REVIEW');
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
      ManualReviewProgress(progressId, 'NO_MUST_HAVE_CRITERIA');
      return;
    }

    LogInfo('Application assessment ' + job.id + ' prepared: ' + assessmentRubric.length + ' criteria will be evaluated. CV text remains redacted locally.');
    const label = 'Application assessment ' + job.id;
    try {
      EnterProgress(progressId, 'AI_ASSESSMENT');
      const response = await RunWithProgress('Application assessment ' + job.id + ' for application ' + job.applicationId + ' (attempt ' + job.attempts + ')', () => geminiClient.AssessApplication(redaction.text, assessmentRubric));
      EnterProgress(progressId, 'EVIDENCE_VALIDATION');
      const preferredModel = typeof geminiClient.GetPreferredModel === 'function' ? geminiClient.GetPreferredModel('ASSESSMENT') : undefined;
      if (PinAssessmentModel && response && response.meta && preferredModel && response.meta.model !== 'mock' && response.meta.model !== preferredModel) {
        const wrongModel = new Error('The assessment was answered by ' + response.meta.model + ' instead of ' + preferredModel + '; it will be scored again so every candidate is judged by the same model.');
        wrongModel.errorCategory = ErrorCategories.PROVIDER_CAPACITY;
        wrongModel.retryable = true;
        throw wrongModel;
      }
      const assessment = ValidateApplicationAssessment(response, redaction.text, assessmentRubric);
      EnterProgress(progressId, 'SCORING');
      const scores = CalculateApplicationScore(assessmentRubric, assessment.judgements);
      EnterProgress(progressId, 'SAVING');
      applicationStore.SaveAssessment(job, assessment.profile, scores.judgements, scores, response && response.meta);
      if (typeof Schedule.ClearStreak === 'function') Schedule.ClearStreak('APPLICATION', job.id);
      MemoryStreaks.delete('APPLICATION:' + job.id);
      CompleteProgress(progressId);
      LogInfo('Anonymous CV assessment completed for application ' + job.applicationId + '.');
    } catch (error) {
      const message = ErrorMessage(error, 'Application assessment failed.');
      if (IsStopped) { applicationStore.RetryAssessment(job, message); HandOffProgress(progressId); return; }
      if (error.unusableResponse) {
        if (job.attempts < MaximumInvalidResponseAttempts) {
          const nextAttemptAtMs = ScheduleRetry({ queueName: 'APPLICATION', jobKey: job.id, job, error, label, message, errorCode: ErrorCategories.INVALID_RESPONSE,
            retry: (retryMessage, options) => applicationStore.RetryAssessment(job, retryMessage, options) });
          RetryProgress(progressId, ErrorCategories.INVALID_RESPONSE, nextAttemptAtMs);
          return;
        }
        Schedule.RecordFailure({ queueName: 'APPLICATION', jobId: job.id, attempt: job.attempts, errorCode: ErrorCategories.INVALID_RESPONSE, message });
        applicationStore.SetManualReview(job, 'The AI could not return verifiable CV evidence; manual review is required.');
        ManualReviewProgress(progressId, ErrorCategories.INVALID_RESPONSE);
        LogWarn('Application ' + job.applicationId + ' was sent for manual review because AI evidence could not be verified.');
        return;
      }
      HandleFailure({ queueName: 'APPLICATION', jobKey: job.id, job, error, label, fallbackMessage: 'Application assessment failed.',
        retry: (retryMessage, options) => applicationStore.RetryAssessment(job, retryMessage, options), fail: (failMessage) => applicationStore.FailAssessment(job, failMessage), progressId });
    }
  }

  const MaximumExtractionAttempts = 3;
  const ExtractionRetryBaseMs = Number.isFinite(Policy.extractionRetryBaseMs) ? Policy.extractionRetryBaseMs : 30000;

  async function ProcessExtractionJob(job) {
    const label = 'CV extraction for application ' + job.applicationId;
    const progressId = CreateProgress('CV_ASSESSMENT', 'APPLICATION', job.applicationId);
    StartProgress(progressId, 'FILE_SECURITY', true);
    LogInfo(label + ' claimed (attempt ' + job.attempts + ').');
    const file = cvExtractionStore.FindFile(job.applicationId);
    if (!file || file.cvRetentionDeletedAt || !file.storagePath) {
      cvExtractionStore.SendToManualReview(job, { category: CvFailureCategories.CV_EXPIRED, reason: DescribeCvFailureForHr(CvFailureCategories.CV_EXPIRED) });
      ManualReviewProgress(progressId, CvFailureCategories.CV_EXPIRED);
      return;
    }
    try {
      const result = await RunWithProgress(label + ' (attempt ' + job.attempts + ')', () => cvProcessor.ProcessCvDocument({
        filePath: file.storagePath,
        mimeType: file.mimeType,
        onStage: (stageKey) => EnterProgress(progressId, stageKey),
        onUnits: (completed, total) => SetProgressUnits(progressId, completed, total),
      }));
      const reviewFindings = (result.securityFindings || []).filter((item) => item.severity === 'REVIEW');
      if (reviewFindings.length) {
        const reasons = [...new Set(reviewFindings.map((item) => item.detail))];
        cvExtractionStore.SendToManualReview(job, { category: CvFailureCategories.SECURITY_REVIEW, reason: DescribeCvFailureForHr(CvFailureCategories.SECURITY_REVIEW, { reasons }),
          text: result.text, diagnostics: result.diagnostics, securityFindings: result.securityFindings });
        ManualReviewProgress(progressId, CvFailureCategories.SECURITY_REVIEW);
        LogWarn(label + ' was flagged (' + reviewFindings.map((item) => item.type).join(', ') + '); no AI assessment was queued.');
        return;
      }
      if (result.failureCategory) {
        cvExtractionStore.SendToManualReview(job, { category: result.failureCategory, reason: DescribeCvFailureForHr(result.failureCategory, result.failureDetails), text: result.text, diagnostics: result.diagnostics, securityFindings: result.securityFindings });
        ManualReviewProgress(progressId, result.failureCategory);
        LogWarn(label + ' found no usable text (' + result.failureCategory + '); a person needs to read it.');
        return;
      }
      const saved = cvExtractionStore.CompleteExtraction(job, result);
      if (!saved.ok) {
        cvExtractionStore.SendToManualReview(job, { category: CvFailureCategories.CV_EXPIRED, reason: DescribeCvFailureForHr(CvFailureCategories.CV_EXPIRED), diagnostics: result.diagnostics });
        ManualReviewProgress(progressId, CvFailureCategories.CV_EXPIRED);
        return;
      }
      HandOffProgress(progressId);
      LogInfo(label + ' finished: ' + result.diagnostics.totalCharacters + ' characters, ' + result.diagnostics.ocrPages + ' page(s) read by OCR. The assessment is queued.');
    } catch (error) {
      const category = error && error.cvCategory ? error.cvCategory : CvFailureCategories.INTERNAL_ERROR;
      const message = ErrorMessage(error, 'CV extraction failed.');
      if (IsStopped) { cvExtractionStore.RequeueExtraction(job, category, message); HandOffProgress(progressId); return; }
      if (error && error.retryable && job.attempts < MaximumExtractionAttempts) {
        const delayMs = ExtractionRetryBaseMs * Math.pow(2, job.attempts - 1);
        const nextAttemptAtMs = Date.now() + delayMs;
        Schedule.Defer({ queueName: 'CV_EXTRACTION', jobId: job.applicationId, nextAttemptAtMs, attempt: job.attempts, errorCode: category, message });
        cvExtractionStore.RequeueExtraction(job, category, message);
        RetryProgress(progressId, category, nextAttemptAtMs);
        LogWarn(label + ' failed (' + category + '); attempt ' + job.attempts + ' of ' + MaximumExtractionAttempts + '. Retry scheduled in ' + Math.ceil(delayMs / 1000) + 's. Other jobs keep running.');
        return;
      }
      Schedule.RecordFailure({ queueName: 'CV_EXTRACTION', jobId: job.applicationId, attempt: job.attempts, errorCode: category, message });
      cvExtractionStore.SendToManualReview(job, { category, reason: DescribeCvFailureForHr(category, error && error.cvDetails), diagnostics: error && error.cvDiagnostics });
      ManualReviewProgress(progressId, category);
      LogWarn(label + ' could not be completed (' + category + '). A person needs to read this CV.');
    }
  }

  async function ProcessOutcomeJob(job) {
    const progressId = CreateProgress('OUTCOME_DRAFT', 'OUTCOME_JOB', job.id, job.requestedBy || null);
    StartProgress(progressId, 'PREPARING');
    try {
      EnterProgress(progressId, 'AI_GENERATION');
      const draft = await RunWithProgress('AI outcome draft ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftOutcomeMessage({ outcome: job.outcome, jobTitle: job.jobTitle }, (stageKey) => EnterProgress(progressId, stageKey)));
      EnterProgress(progressId, 'VALIDATING');
      EnterProgress(progressId, 'SAVING');
      if (!outcomeStore.SaveDraft(job.id, draft.subject, draft.body)) throw new Error('The outcome draft was no longer waiting to be saved.');
      CompleteProgress(progressId);
      LogInfo('AI outcome draft ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'OUTCOME', jobKey: job.id, job, error, label: 'AI outcome draft ' + job.id, fallbackMessage: 'Outcome draft generation failed.',
        retry: (message, options) => outcomeStore.RetryDraft(job.id, message, options), fail: (message) => outcomeStore.FailDraft(job.id, message), progressId });
    }
  }

  async function ProcessQuestionPackJob(job) {
    const progressId = CreateProgress('QUESTION_PACK', 'APPLICATION', job.applicationId, job.requestedBy || null);
    StartProgress(progressId, 'PREPARING');
    try {
      EnterProgress(progressId, 'AI_GENERATION');
      const questions = await RunWithProgress('AI question pack ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftQuestionPack({ jobTitle: job.jobTitle, level: job.seniority, gaps: job.gaps }, (stageKey) => EnterProgress(progressId, stageKey)));
      EnterProgress(progressId, 'VALIDATING');
      EnterProgress(progressId, 'SAVING');
      if (!questionPackStore.SaveDraft(job.id, questions)) throw new Error('The question pack was no longer waiting to be saved.');
      CompleteProgress(progressId);
      LogInfo('AI question pack ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'QUESTION_PACK', jobKey: job.id, job, error, label: 'AI question pack ' + job.id, fallbackMessage: 'Question pack generation failed.',
        retry: (message, options) => questionPackStore.RetryDraft(job.id, message, options), fail: (message) => questionPackStore.FailDraft(job.id, message), progressId });
    }
  }

  async function ProcessInterviewSummaryJob(job) {
    const progressId = CreateProgress('INTERVIEW_SUMMARY', 'SUMMARY_JOB', job.id, job.requestedBy || null);
    StartProgress(progressId, 'PREPARING');
    try {
      const prepared = summaryService.PrepareDraft(job.applicationId, job.phasePosition);
      if (!prepared.ok) {
        summaryStore.FailDraft(job.id, SummaryFailureMessages.PHASE_NOT_READY);
        FailProgress(progressId, 'PHASE_NOT_READY');
        return;
      }
      EnterProgress(progressId, 'AI_GENERATION');
      const draft = await RunWithProgress('AI interview summary ' + job.id + ' (attempt ' + job.attempts + ')', () => geminiClient.DraftInterviewSummary(prepared.input, prepared.possibleBranches, (stageKey) => EnterProgress(progressId, stageKey)));
      EnterProgress(progressId, 'VALIDATING');
      if (!summaryService.CheckSuggestedBranchIsPossible(job.applicationId, job.phasePosition, draft.suggestedBranch)) {
        summaryStore.FailDraft(job.id, SummaryFailureMessages.BRANCH_NOT_POSSIBLE);
        FailProgress(progressId, 'BRANCH_NOT_POSSIBLE');
        LogWarn('AI interview summary ' + job.id + ' suggested a next step that does not fit the phases that are left.');
        return;
      }
      EnterProgress(progressId, 'SAVING');
      if (!summaryStore.SaveDraft(job.id, Object.assign({}, draft, { inputFingerprint: prepared.inputFingerprint }))) {
        throw new Error('The interview summary was no longer waiting to be saved.');
      }
      CompleteProgress(progressId);
      LogInfo('AI interview summary ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'SUMMARY', jobKey: job.id, job, error, label: 'AI interview summary ' + job.id, fallbackMessage: 'Interview summary generation failed.',
        retry: (message, options) => summaryStore.RetryDraft(job.id, message, options), fail: (message) => summaryStore.FailDraft(job.id, message), progressId });
    }
  }

  async function ProcessRubricJob(job) {
    const progressId = CreateProgress('RUBRIC', 'HIRING_REQUEST', job.requestId);
    StartProgress(progressId, 'AI_DESCRIPTIONS', true);
    try {
      const request = requestStore.FindById(job.requestId);
      if (!request) throw new Error('The job requisition no longer exists.');
      const drafts = await RunWithProgress('AI rubric draft for requisition ' + job.requestId + ' (attempt ' + job.attempts + ')', () =>
        geminiClient.DraftRubricDescriptions({ jobTitle: request.jobTitle, level: request.seniority, rows: job.rows },
          (stageKey) => EnterProgress(progressId, stageKey)));
      EnterProgress(progressId, 'SAVING_DESCRIPTIONS');
      let hasFailedRows = false;
      drafts.forEach((draft) => {
        if (draft.descriptions) {
          const row = job.rows.find((item) => item.id === draft.id);
          if (!row || vacancyStore.SaveRubricDraft(draft.id, row.name, draft.descriptions) === false) {
            throw new Error('A rubric description was no longer waiting to be saved.');
          }
        } else {
          vacancyStore.FailRubricDraft(draft.id);
          hasFailedRows = true;
        }
      });
      if (hasFailedRows) {
        FailProgress(progressId, 'DESCRIPTION_VALIDATION_FAILED');
        LogWarn('Some rubric descriptions could not be validated for requisition ' + job.requestId + '; affected rows remain failed for HR review.');
      } else CompleteProgress(progressId);
      LogInfo('AI rubric draft finished for requisition ' + job.requestId + '.');
    } catch (error) {
      HandleFailure({ queueName: 'RUBRIC', jobKey: job.requestId, job, error, label: 'AI rubric draft for requisition ' + job.requestId, fallbackMessage: 'Rubric drafting failed.',
        retry: (message, options) => job.rows.forEach((row) => vacancyStore.RetryRubricDraft(row.id, options)), fail: () => job.rows.forEach((row) => vacancyStore.FailRubricDraft(row.id)), progressId });
    }
  }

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

  function ProgressForClaimedJob(queueName, job) {
    switch (queueName) {
      case 'AI_SKILLS': return CreateProgress('SKILLS', 'HIRING_REQUEST', job.requestId, job.requestedBy || null);
      case 'ADVERT': return CreateProgress('ADVERT', 'HIRING_REQUEST', job.requestId, job.requestedBy || null);
      case 'RUBRIC': return CreateProgress('RUBRIC', 'HIRING_REQUEST', job.requestId);
      case 'CV_EXTRACTION':
      case 'APPLICATION': return CreateProgress('CV_ASSESSMENT', 'APPLICATION', job.applicationId);
      case 'OUTCOME': return CreateProgress('OUTCOME_DRAFT', 'OUTCOME_JOB', job.id, job.requestedBy || null);
      case 'QUESTION_PACK': return CreateProgress('QUESTION_PACK', 'APPLICATION', job.applicationId, job.requestedBy || null);
      case 'SUMMARY': return CreateProgress('INTERVIEW_SUMMARY', 'SUMMARY_JOB', job.id, job.requestedBy || null);
      default: return null;
    }
  }

  async function ProcessSafely(queue, job) {
    try {
      await queue.process(job);
    } catch (error) {
      const message = 'Unexpected internal error: ' + ErrorMessage(error, 'unknown error.');
      LogError('AI job in queue ' + queue.name + ' stopped unexpectedly. ' + message);
      try {
        Schedule.RecordFailure({ queueName: queue.name, jobId: queue.key(job), attempt: job.attempts, errorCode: 'INTERNAL_ERROR', message });
        queue.fail(job, message);
        const progressId = ProgressForClaimedJob(queue.name, job);
        if (queue.name === 'CV_EXTRACTION') ManualReviewProgress(progressId, 'INTERNAL_ERROR');
        else FailProgress(progressId, 'INTERNAL_ERROR');
      } catch (secondError) {
        LogError('Could not mark the failed AI job: ' + ErrorMessage(secondError, 'unknown error.'));
      }
    }
  }

  function ScheduleNextWake() {
    if (WakeTimer) { clearTimeout(WakeTimer); WakeTimer = null; }
    if (IsStopped) return;
    const nextAtMs = Schedule.GetEarliestDeferralMs();
    if (nextAtMs === null) return;
    const delayMs = Math.min(LargestTimerDelayMs, Math.max(50, nextAtMs - Date.now() + 25));
    WakeTimer = setTimeout(() => { WakeTimer = null; Wake(); }, delayMs);
    if (typeof WakeTimer.unref === 'function') WakeTimer.unref();
  }

  function CountActiveBatchJobs() {
    return [...ActiveJobKeys].filter((key) => BatchQueueNames.has(key.split(':')[0])).length;
  }

  function ClaimNextJob() {
    const batchAllowed = CountActiveBatchJobs() < WorkerConcurrency - ReservedInteractiveSlots;
    for (let step = 0; step < Queues.length; step += 1) {
      const index = (NextQueueIndex + step) % Queues.length;
      const queue = Queues[index];
      if (!batchAllowed && BatchQueueNames.has(queue.name)) continue;
      const job = queue.claim();
      if (!job) continue;
      const jobKey = queue.key(job);
      const activeKey = queue.name + ':' + jobKey;
      if (ActiveJobKeys.has(activeKey)) continue;
      Schedule.MarkClaimed(queue.name, jobKey);
      HasLoggedIdle = false;
      NextQueueIndex = (index + 1) % Queues.length;
      return { queue, job, activeKey };
    }
    return null;
  }

  async function RunWorker() {
    if (IsDispatching || IsStopped) return;
    IsDispatching = true;
    const launched = [];
    try {
      if (!IsRunning && ActiveJobs.size === 0) {
        LogInfo('AI worker is active; checking persistent AI queues (concurrency ' + WorkerConcurrency + ').');
        LogAssessmentQueueStats('Current queue status — ');
      }
      while (!IsStopped && ActiveJobs.size < WorkerConcurrency) {
        const claimed = ClaimNextJob();
        if (!claimed) break;
        const { queue, job, activeKey } = claimed;
        ActiveJobKeys.add(activeKey);
        IsRunning = true;
        const task = Promise.resolve()
          .then(() => ProcessSafely(queue, job))
          .catch((error) => LogError('AI job ' + activeKey + ' escaped its handler: ' + ErrorMessage(error, 'Unknown job error.')))
          .finally(() => {
            ActiveJobs.delete(activeKey);
            ActiveJobKeys.delete(activeKey);
            IsRunning = ActiveJobs.size > 0 || IsDispatching;
            if (!IsStopped) Wake();
          });
        ActiveJobs.set(activeKey, task);
        launched.push(task);
      }
    } finally {
      IsDispatching = false;
      IsRunning = ActiveJobs.size > 0;
      if (ActiveJobs.size === 0) LogQueueIdle();
      ScheduleNextWake();
    }
    await Promise.allSettled(launched);
  }

  function Wake() {
    setImmediate(() => RunWorker().catch((error) => LogError('AI worker stopped unexpectedly: ' + ErrorMessage(error, 'Unknown worker error.'))));
  }

  async function RunUntilSettled(maxWaitMs = 10000) {
    const deadline = Date.now() + maxWaitMs;
    while (!IsStopped && Date.now() < deadline) {
      await RunWorker();
      await new Promise((resolve) => setImmediate(resolve));
      if (ActiveJobs.size > 0) {
        await Promise.allSettled([...ActiveJobs.values()]);
        continue;
      }
      const nextAtMs = Schedule.GetEarliestDeferralMs();
      if (nextAtMs === null || Date.now() >= deadline) break;
      await Sleep(Math.min(Math.max(0, nextAtMs - Date.now()) + 10, deadline - Date.now()));
    }
  }

  function Enqueue(requestId, requestedBy, jobType) {
    const jobId = jobType === 'DRAFT_ADVERT' ? vacancyStore.EnqueueAdvert(requestId, requestedBy) : aiStore.Enqueue(requestId, requestedBy, jobType);
    CreateProgress(jobType === 'DRAFT_ADVERT' ? 'ADVERT' : 'SKILLS', 'HIRING_REQUEST', requestId, requestedBy || null);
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
    const currentJobs = [...CurrentJobLabels];
    return { isRunning: IsRunning || IsDispatching || ActiveJobs.size > 0, isStopped: IsStopped, currentJob: currentJobs[0] || null, currentJobs, activeJobs: ActiveJobs.size, workerConcurrency: WorkerConcurrency, waitingForRetry: Schedule.CountDeferred() };
  }

  function GetDiagnostics() {
    return {
      worker: GetStatus(),
      retryPolicy: { maximumAttempts: MaximumAttempts, baseMs: RetryBaseMs, maxMs: RetryMaxMs, workerConcurrency: WorkerConcurrency, reservedInteractiveSlots: ReservedInteractiveSlots },
      waitingJobs: Schedule.ListDeferred(25).map((item) => ({
        queue: item.queueName, jobId: item.jobId, retryAt: new Date(item.nextAttemptAtMs).toISOString(), lastErrorCode: item.lastErrorCode,
      })),
      models: geminiClient && typeof geminiClient.GetModelHealth === 'function' ? geminiClient.GetModelHealth() : [],
    };
  }

  async function Stop() {
    IsStopped = true;
    if (WakeTimer) { clearTimeout(WakeTimer); WakeTimer = null; }
    while (IsRunning || IsDispatching || ActiveJobs.size > 0) await new Promise((resolve) => setTimeout(resolve, 25));
  }

  return { Enqueue, Wake, Start, Stop, RunWorker, RunUntilSettled, GetStatus, GetDiagnostics };
}

module.exports = { CreateSkillJobQueue };
