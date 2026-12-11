'use strict';

// I create a single worker that processes durable AI jobs and keeps temporary provider failures retryable.
function CreateSkillJobQueue({ aiStore, requestStore, vacancyStore, geminiClient, logger, retryDelays }) {
  const Delays = retryDelays || [1000, 2000, 4000];
  let IsRunning = false;
  let IsStopped = false;

  // I pause between attempts without blocking the rest of the application.
  function Wait(milliseconds) { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }

  // I treat rate limits and temporary server failures as retryable, but not malformed requests or bad keys.
  function IsRetryable(error) { return error && (error.status === 429 || (error.status >= 500 && error.status <= 599) || error.name === 'TimeoutError' || error.name === 'TypeError'); }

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
      });
      vacancyStore.SaveDraft(job.requestId, advert);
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

  // I drain both durable queues in order and make sure only one worker loop runs in this process.
  async function RunWorker() {
    if (IsRunning || IsStopped) return;
    IsRunning = true;
    try {
      while (!IsStopped) {
        const job = aiStore.ClaimNext();
        if (job) { await ProcessJob(job); continue; }
        const advertJob = vacancyStore && vacancyStore.ClaimAdvertJob();
        if (advertJob) { await ProcessAdvertJob(advertJob); continue; }
        break;
      }
    } finally { IsRunning = false; }
  }

  // I enqueue a job and start the worker on the next event-loop turn, so the HTTP request returns promptly.
  function Enqueue(requestId, requestedBy, jobType) {
    const jobId = jobType === 'DRAFT_ADVERT' ? vacancyStore.EnqueueAdvert(requestId, requestedBy) : aiStore.Enqueue(requestId, requestedBy, jobType);
    setImmediate(() => RunWorker().catch((error) => logger.LogError('AI worker stopped unexpectedly: ' + error.message)));
    return jobId;
  }

  // I resume any jobs left queued when the application starts.
  function Start() { setImmediate(() => RunWorker().catch((error) => logger.LogError('AI worker stopped unexpectedly: ' + error.message))); }

  // I prevent new work from starting while the server is shutting down.
  async function Stop() {
    IsStopped = true;
    while (IsRunning) await Wait(50);
  }

  return { Enqueue, Start, Stop, RunWorker };
}

module.exports = { CreateSkillJobQueue };
