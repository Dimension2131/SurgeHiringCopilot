'use strict';

const { EnsureJobScheduleTable, NotDeferredCondition } = require('./JobSchedule');

const { RunInTransaction } = require('./Transactions');

// I create the persistent AI job and skill tables beside the existing requisition data.
function CreateAIStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS ai_jobs (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' request_id INTEGER NOT NULL REFERENCES hiring_requests(id) ON DELETE CASCADE,' +
    ' requested_by INTEGER NOT NULL REFERENCES users(id),' +
    " job_type TEXT NOT NULL CHECK (job_type IN ('INITIAL_SKILLS', 'REGENERATE_SKILLS'))," +
    " status TEXT NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'))," +
    ' attempts INTEGER NOT NULL DEFAULT 0,' +
    ' error_message TEXT,' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    " updated_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_ai_jobs_queue ON ai_jobs(status, id);' +
    'CREATE INDEX IF NOT EXISTS idx_ai_jobs_request ON ai_jobs(request_id, id DESC);' +
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_jobs_one_active_per_request ON ai_jobs(request_id) WHERE status IN (\'QUEUED\', \'RUNNING\');' +
    'CREATE TABLE IF NOT EXISTS requisition_skills (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' request_id INTEGER NOT NULL REFERENCES hiring_requests(id) ON DELETE CASCADE,' +
    " category TEXT NOT NULL CHECK (category IN ('MUST_HAVE', 'NICE_TO_HAVE'))," +
    ' name TEXT NOT NULL,' +
    ' weight INTEGER NOT NULL CHECK (weight BETWEEN 1 AND 5),' +
    ' position INTEGER NOT NULL CHECK (position >= 0),' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_requisition_skills_order ON requisition_skills(request_id, category, position, id);'
  );

  // I recover jobs interrupted by a process restart. The worker claims them again from the durable queue.
  db.exec("UPDATE ai_jobs SET status = 'QUEUED', updated_at = datetime('now') WHERE status = 'RUNNING';");

  EnsureJobScheduleTable(db);
  const statements = {
    enqueue: db.prepare("INSERT INTO ai_jobs (request_id, requested_by, job_type, status) VALUES (?, ?, ?, 'QUEUED')"),
    findJob: db.prepare('SELECT id, request_id AS requestId, requested_by AS requestedBy, job_type AS jobType, status, attempts, error_message AS errorMessage, created_at AS createdAt, updated_at AS updatedAt FROM ai_jobs WHERE id = ?'),
    latestJob: db.prepare('SELECT id, job_type AS jobType, status, attempts, error_message AS errorMessage, created_at AS createdAt, updated_at AS updatedAt FROM ai_jobs WHERE request_id = ? ORDER BY id DESC LIMIT 1'),
    nextJob: db.prepare("SELECT id, request_id AS requestId, requested_by AS requestedBy, job_type AS jobType, attempts FROM ai_jobs WHERE status = 'QUEUED' AND " + NotDeferredCondition('AI_SKILLS', 'ai_jobs.id') + " ORDER BY id LIMIT 1"),
    claimJob: db.prepare("UPDATE ai_jobs SET status = 'RUNNING', attempts = attempts + 1, updated_at = datetime('now') WHERE id = ? AND status = 'QUEUED'"),
    finishJob: db.prepare("UPDATE ai_jobs SET status = 'COMPLETED', error_message = NULL, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    retryJob: db.prepare("UPDATE ai_jobs SET status = 'QUEUED', attempts = CASE WHEN ? = 1 THEN MAX(0, attempts - 1) ELSE attempts END, error_message = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    failJob: db.prepare("UPDATE ai_jobs SET status = 'FAILED', error_message = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    listSkills: db.prepare('SELECT id, category, name, weight, position FROM requisition_skills WHERE request_id = ? ORDER BY CASE category WHEN \'MUST_HAVE\' THEN 0 ELSE 1 END, position, id'),
    deleteSkills: db.prepare('DELETE FROM requisition_skills WHERE request_id = ?'),
    insertSkill: db.prepare('INSERT INTO requisition_skills (request_id, category, name, weight, position) VALUES (?, ?, ?, ?, ?)'),
    updateStatus: db.prepare("UPDATE hiring_requests SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ?"),
    touchRequest: db.prepare("UPDATE hiring_requests SET updated_at = datetime('now') WHERE id = ? AND status = ?"),
    insertEvent: db.prepare('INSERT INTO hiring_request_events (request_id, actor_id, event_type, from_status, to_status, comment) VALUES (?, ?, ?, ?, ?, ?)'),
  };

  // I return a queued job id and leave the worker to claim it asynchronously.
  function Enqueue(requestId, requestedBy, jobType) {
    const result = statements.enqueue.run(requestId, requestedBy, jobType);
    return Number(result.lastInsertRowid);
  }

  // I atomically claim the oldest queued job so two workers cannot process the same row.
  function ClaimNext() {
    const job = statements.nextJob.get();
    if (!job) return undefined;
    if (Number(statements.claimJob.run(job.id).changes) === 0) return undefined;
    return Object.assign({}, job, { attempts: job.attempts + 1 });
  }

  // I replace a requisition's complete skill list in one transaction, so HR never sees half a generated list.
  function ReplaceSkills(requestId, skills, expectedStatus) {
    return RunInTransaction(db, () => {
      if (Number(statements.touchRequest.run(requestId, expectedStatus).changes) === 0) return { ok: false, reason: 'changed' };
      statements.deleteSkills.run(requestId);
      skills.forEach((skill, index) => statements.insertSkill.run(requestId, skill.category, skill.name, skill.weight, index));
      return { ok: true };
    });
  }

  // I save a successful initial generation and move the requisition into HR review together.
  function SaveGeneratedSkills(job, skills) {
    return RunInTransaction(db, () => {
      const request = db.prepare('SELECT status FROM hiring_requests WHERE id = ?').get(job.requestId);
      if (!request) throw new Error('The job requisition no longer exists.');
      if (job.jobType === 'INITIAL_SKILLS' && request.status !== 'REQUIREMENTS_ANALYSIS') {
        throw new Error('The job requisition changed before the skill list was ready.');
      }
      if (job.jobType === 'REGENERATE_SKILLS' && request.status !== 'REQUIREMENTS_REVIEW') {
        throw new Error('The job requisition changed before the replacement skill list was ready.');
      }
      statements.deleteSkills.run(job.requestId);
      skills.forEach((skill, index) => statements.insertSkill.run(job.requestId, skill.category, skill.name, skill.weight, index));
      if (job.jobType === 'INITIAL_SKILLS') {
        const changed = statements.updateStatus.run('REQUIREMENTS_REVIEW', job.requestId, 'REQUIREMENTS_ANALYSIS');
        if (Number(changed.changes) === 0) throw new Error('The job requisition changed before the skill list was ready.');
        statements.insertEvent.run(job.requestId, job.requestedBy, 'AI_SKILLS_GENERATED', 'REQUIREMENTS_ANALYSIS', 'REQUIREMENTS_REVIEW', null);
      }
      statements.finishJob.run(job.id);
      return { ok: true };
    });
  }

  return {
    Enqueue,
    // I look up one queue row without exposing the database's special row object.
    FindJob(id) { const row = statements.findJob.get(id); return row ? Object.assign({}, row) : undefined; },
    // I show HR the most recent generation job and its current status.
    LatestJob(requestId) { const row = statements.latestJob.get(requestId); return row ? Object.assign({}, row) : undefined; },
    ClaimNext,
    // I list the saved skills in their must-have/nice-to-have order.
    ListSkills(requestId) { return statements.listSkills.all(requestId).map((row) => Object.assign({}, row)); },
    ReplaceSkills,
    SaveGeneratedSkills,
    // I put a temporary failure back in the durable queue for another attempt.
    RetryJob(id, message, options = {}) { statements.retryJob.run(options.preserveAttempt ? 1 : 0, message, id); },
    // I record a final failure so HR can choose to retry manually.
    FailJob(id, message) { statements.failJob.run(message, id); },
    // I mark a claimed job as complete after its work has been saved.
    CompleteJob(id) { statements.finishJob.run(id); },
  };
}

module.exports = { CreateAIStore };
