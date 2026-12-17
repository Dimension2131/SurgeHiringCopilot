'use strict';

// Read only durable queue state for an existing progress subject. The reader deliberately returns identifiers,
// statuses and retry times only; it never reads prompts, CV text, candidate names or provider payloads.
function CreateProgressQueueStateReader({ db, summaryStatusReader = null, now = Date.now }) {
  const queries = {
    skills: db.prepare('SELECT id, status FROM ai_jobs WHERE request_id = ? ORDER BY id DESC LIMIT 1'),
    advert: db.prepare('SELECT id, status FROM vacancy_ai_jobs WHERE request_id = ? ORDER BY id DESC LIMIT 1'),
    rubric: db.prepare(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN draft_status = 'QUEUED' THEN 1 ELSE 0 END) AS queued, " +
      "SUM(CASE WHEN draft_status = 'RUNNING' THEN 1 ELSE 0 END) AS running, " +
      "SUM(CASE WHEN draft_status = 'FAILED' THEN 1 ELSE 0 END) AS failed " +
      'FROM vacancy_rubric WHERE request_id = ?'
    ),
    extraction: db.prepare('SELECT status FROM application_extractions WHERE application_id = ?'),
    assessment: db.prepare('SELECT id, status FROM application_ai_jobs WHERE application_id = ?'),
    application: db.prepare('SELECT assessment_status AS status FROM vacancy_applications WHERE id = ?'),
    outcome: db.prepare('SELECT id, status FROM outcome_messages WHERE id = ?'),
    questionPack: db.prepare('SELECT id, status FROM question_packs WHERE application_id = ?'),
    retry: db.prepare('SELECT next_attempt_at_ms AS nextAttemptAtMs FROM ai_job_schedule WHERE queue_name = ? AND job_id = ?'),
  };

  function MapJob(row, queueName) {
    if (!row) return { status: 'MISSING' };
    const state = String(row.status || '').toUpperCase();
    const status = state === 'QUEUED' || state === 'RUNNING' ? state
      : ['COMPLETED', 'DRAFT', 'DRAFTED', 'SENT', 'NO_GAPS'].includes(state) ? 'COMPLETED'
        : state === 'MANUAL_REVIEW' ? 'MANUAL_REVIEW'
          : state === 'FAILED' ? 'FAILED' : 'MISSING';
    const result = { status, queueName, jobId: Number(row.id) };
    if (status === 'QUEUED' || status === 'RUNNING') {
      const retry = queries.retry.get(queueName, result.jobId);
      const retryAtMs = retry && Number(retry.nextAttemptAtMs);
      if (retryAtMs > now()) result.nextRetryAtMs = retryAtMs;
    }
    return result;
  }

  function GetState(operation) {
    const subjectId = Number(operation && operation.subjectId);
    if (!Number.isInteger(subjectId) || subjectId < 1) return { status: 'MISSING' };

    switch (operation.operationType) {
      case 'SKILLS': return MapJob(queries.skills.get(subjectId), 'AI_SKILLS');
      case 'ADVERT': return MapJob(queries.advert.get(subjectId), 'ADVERT');
      case 'RUBRIC': {
        const rows = queries.rubric.get(subjectId);
        if (!rows || Number(rows.total) === 0) return { status: 'MISSING' };
        if (Number(rows.queued) > 0) return { status: 'QUEUED', queueName: 'RUBRIC', jobId: subjectId, nextRetryAtMs: RetryAt('RUBRIC', subjectId) };
        if (Number(rows.running) > 0) return { status: 'RUNNING', queueName: 'RUBRIC', jobId: subjectId };
        if (Number(rows.failed) > 0) return { status: 'FAILED' };
        return { status: 'COMPLETED' };
      }
      case 'CV_ASSESSMENT': {
        const extraction = queries.extraction.get(subjectId);
        if (extraction && ['QUEUED', 'RUNNING', 'MANUAL_REVIEW'].includes(extraction.status)) {
          if (extraction.status === 'MANUAL_REVIEW') return { status: 'MANUAL_REVIEW' };
          return MapJob({ id: subjectId, status: extraction.status }, 'CV_EXTRACTION');
        }
        const assessment = queries.assessment.get(subjectId);
        if (assessment) return MapJob(assessment, 'APPLICATION');
        const application = queries.application.get(subjectId);
        if (!application) return { status: 'MISSING' };
        if (application.status === 'ASSESSED') return { status: 'COMPLETED' };
        if (application.status === 'MANUAL_REVIEW') return { status: 'MANUAL_REVIEW' };
        if (application.status === 'FAILED') return { status: 'FAILED' };
        return { status: 'MISSING' };
      }
      case 'OUTCOME_DRAFT': return MapJob(queries.outcome.get(subjectId), 'OUTCOME');
      case 'QUESTION_PACK': return MapJob(queries.questionPack.get(subjectId), 'QUESTION_PACK');
      case 'INTERVIEW_SUMMARY': return MapJob(summaryStatusReader ? summaryStatusReader.GetProgressQueueState(subjectId) : undefined, 'SUMMARY');
      default: return { status: 'MISSING' };
    }
  }

  function RetryAt(queueName, jobId) {
    const row = queries.retry.get(queueName, jobId);
    const retryAtMs = row && Number(row.nextAttemptAtMs);
    return retryAtMs > now() ? retryAtMs : null;
  }

  return { GetState };
}

module.exports = { CreateProgressQueueStateReader };
