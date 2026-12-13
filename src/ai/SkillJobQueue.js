'use strict';

const { RedactCvText } = require('../applications/ApplicationRedaction');
const { ValidateApplicationAssessment } = require('../applications/ApplicationAssessment');
const { CalculateApplicationScore, IsCvAssessableCriterion } = require('../applications/ApplicationScoring');

// I create one worker for the existing AI queues, the durable application-assessment queue and the outcome draft queue.
function CreateSkillJobQueue({ aiStore, requestStore, vacancyStore, applicationStore, outcomeStore, geminiClient, logger, retryDelays }) {
  const Delays = retryDelays || [1000, 2000, 4000];
  let IsRunning = false;
  let IsStopped = false;

  // I pause between attempts without blocking the rest of the application.
  function Wait(milliseconds) { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }

  // I treat rate limits and temporary server failures as retryable, but not malformed requests or bad keys.
  function IsRetryable(error) {
    return error && (error.status === 429 || (error.status >= 500 && error.status <= 599) || error.name === 'TimeoutError' || error.name === 'TypeError');
  }

  // I process one claimed skill job; the queue row records each attempt before the provider is called.
  async function ProcessJob(job) {
    const request = requestStore.FindById(job.requestId);
    if (!request) { aiStore.FailJob(job.id, 'The job requisition no longer exists.'); return; }
    try {
      const skills = await geminiClient.GenerateSkills(request.jobDescription, request.jobTitle);
      aiStore.SaveGeneratedSkills(job, skills);
      logger.LogInfo('AI skill job ' + job.id + ' completed for requisition ' + job.requestId + '.');
    } catch (error) {
      const message = error && error.message ? error.message.slice(0, 300) : 'AI skill generation failed.';
      if (IsStopped) {
        aiStore.RetryJob(job.id, message);
        return;
      }
      const hasRetry = IsRetryable(error) && job.attempts <= Delays.length;
      if (hasRetry) {
        aiStore.RetryJob(job.id, message);
        logger.LogWarn('AI skill job ' + job.id + ' will retry after a temporary provider error.');
        await Wait(Delays[job.attempts - 1] || Delays[Delays.length - 1]);
      } else {
        aiStore.FailJob(job.id, message);
        logger.LogError('AI skill job ' + job.id + ' failed: ' + message);
      }
    }
  }

  // I generate a vacancy advert in the same durable worker, using the same retry policy as skill generation.
  async function ProcessAdvertJob(job) {
    const request = requestStore.FindById(job.requestId);
    if (!request) { vacancyStore.FailAdvertJob(job.id, 'The job requisition no longer exists.'); return; }
    try {
      const advert = await geminiClient.GenerateAdvert({
        jobTitle: request.jobTitle, seniority: request.seniority, location: request.location,
        workArrangement: request.workArrangement, positions: request.positions,
        jobDescription: request.jobDescription, skills: aiStore.ListSkills(job.requestId),
      }, (progressText, progressMode) => vacancyStore.UpdateAdvertProgress(job.id, progressText, progressMode));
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
      const message = error && error.message ? error.message.slice(0, 300) : 'AI advert generation failed.';
      if (IsStopped) { vacancyStore.RetryAdvertJob(job.id, message); return; }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        vacancyStore.RetryAdvertJob(job.id, message);
        logger.LogWarn('AI advert job ' + job.id + ' will retry after a temporary provider error.');
        await Wait(Delays[job.attempts - 1] || Delays[Delays.length - 1]);
      } else {
        vacancyStore.FailAdvertJob(job.id, message);
        logger.LogError('AI advert job ' + job.id + ' failed: ' + message);
      }
    }
  }

  // I assess one application only after local redaction has removed identity and organisation details.
  async function ProcessApplicationJob(job) {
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

    try {
      const response = await geminiClient.AssessApplication(redaction.text, assessmentRubric);
      const assessment = ValidateApplicationAssessment(response, redaction.text, assessmentRubric);
      const scores = CalculateApplicationScore(assessmentRubric, assessment.judgements);
      applicationStore.SaveAssessment(job, assessment.profile, scores.judgements, scores);
      logger.LogInfo('Anonymous CV assessment completed for application ' + job.applicationId + '.');
    } catch (error) {
      const message = error && error.message ? error.message.slice(0, 300) : 'Application assessment failed.';
      if (IsStopped) {
        applicationStore.RetryAssessment(job, message);
        return;
      }
      if (error.unusableResponse) {
        applicationStore.SetManualReview(job, 'The AI could not return verifiable CV evidence; manual review is required.');
        logger.LogWarn('Application ' + job.applicationId + ' was sent for manual review because AI evidence could not be verified.');
        return;
      }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        applicationStore.RetryAssessment(job, message);
        logger.LogWarn('Application assessment ' + job.id + ' will retry after a temporary provider error.');
        await Wait(Delays[job.attempts - 1] || Delays[Delays.length - 1]);
      } else {
        applicationStore.FailAssessment(job, message);
        logger.LogError('Application assessment ' + job.id + ' failed: ' + message);
      }
    }
  }

  // I write one outcome draft. The AI sees only the outcome kind and the job title. A failed draft never sends
  // anything: it stays in the table for HR to retry, and nothing reaches the candidate.
  async function ProcessOutcomeJob(job) {
    try {
      const draft = await geminiClient.DraftOutcomeMessage({ outcome: job.outcome, jobTitle: job.jobTitle });
      outcomeStore.SaveDraft(job.id, draft.subject, draft.body);
      logger.LogInfo('AI outcome draft ' + job.id + ' completed for application ' + job.applicationId + '.');
    } catch (error) {
      const message = error && error.message ? error.message.slice(0, 300) : 'Outcome draft generation failed.';
      if (IsStopped) { outcomeStore.RetryDraft(job.id, message); return; }
      if (IsRetryable(error) && job.attempts <= Delays.length) {
        outcomeStore.RetryDraft(job.id, message);
        logger.LogWarn('AI outcome draft ' + job.id + ' will retry after a temporary provider error.');
        await Wait(Delays[job.attempts - 1] || Delays[Delays.length - 1]);
      } else {
        outcomeStore.FailDraft(job.id, message);
        logger.LogError('AI outcome draft ' + job.id + ' failed: ' + message);
      }
    }
  }

  // I drain the durable queues in order and make sure only one worker loop runs in this process.
  async function RunWorker() {
    if (IsRunning || IsStopped) return;
    IsRunning = true;
    try {
      while (!IsStopped) {
        const job = aiStore.ClaimNext();
        if (job) { await ProcessJob(job); continue; }
        const advertJob = vacancyStore && vacancyStore.ClaimAdvertJob();
        if (advertJob) { await ProcessAdvertJob(advertJob); continue; }
        const applicationJob = applicationStore && applicationStore.ClaimNextAssessment();
        if (applicationJob) { await ProcessApplicationJob(applicationJob); continue; }
        const outcomeJob = outcomeStore && outcomeStore.ClaimNextDraft();
        if (outcomeJob) { await ProcessOutcomeJob(outcomeJob); continue; }
        break;
      }
    } finally { IsRunning = false; }
  }

  // I wake the worker after a new application or another AI task has been saved.
  function Wake() { setImmediate(() => RunWorker().catch((error) => logger.LogError('AI worker stopped unexpectedly: ' + error.message))); }

  // I enqueue a requisition job and start the worker on the next event-loop turn.
  function Enqueue(requestId, requestedBy, jobType) {
    const jobId = jobType === 'DRAFT_ADVERT' ? vacancyStore.EnqueueAdvert(requestId, requestedBy) : aiStore.Enqueue(requestId, requestedBy, jobType);
    Wake();
    return jobId;
  }

  // I resume every durable queue when the application starts.
  function Start() { Wake(); }

  // I prevent new work from starting while the server is shutting down.
  async function Stop() {
    IsStopped = true;
    while (IsRunning) await Wait(50);
  }

  return { Enqueue, Wake, Start, Stop, RunWorker };
}

module.exports = { CreateSkillJobQueue };
