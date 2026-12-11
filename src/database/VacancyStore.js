'use strict';

const { RunInTransaction } = require('./Transactions');
const { AddColumnIfMissing, ColumnExists } = require('./SchemaHelpers');

// I keep advert drafts, publication state and the interview rubric beside the requisition they belong to.
function CreateVacancyStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS vacancy_adverts (' +
    ' request_id INTEGER PRIMARY KEY REFERENCES hiring_requests(id) ON DELETE CASCADE,' +
    ' advert_text TEXT NOT NULL DEFAULT \'\',' +
    " status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED'))," +
    ' published_at TEXT, updated_at TEXT NOT NULL DEFAULT (datetime(\'now\'))' +
    ');' +
    'CREATE TABLE IF NOT EXISTS vacancy_rubric (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' request_id INTEGER NOT NULL REFERENCES hiring_requests(id) ON DELETE CASCADE,' +
    ' name TEXT NOT NULL,' +
    " category TEXT NOT NULL CHECK (category IN ('MUST_HAVE', 'NICE_TO_HAVE'))," +
    ' weight INTEGER NOT NULL CHECK (weight BETWEEN 1 AND 5),' +
    ' score_descriptions TEXT NOT NULL,' +
    ' position INTEGER NOT NULL,' +
    " assessment_scope TEXT NOT NULL DEFAULT 'CV' CHECK (assessment_scope IN ('CV', 'INTERVIEW'))" +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_vacancy_rubric_request ON vacancy_rubric(request_id, position);' +
    'CREATE TABLE IF NOT EXISTS vacancy_ai_jobs (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' request_id INTEGER NOT NULL REFERENCES hiring_requests(id) ON DELETE CASCADE,' +
    ' requested_by INTEGER NOT NULL REFERENCES users(id),' +
    " status TEXT NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'))," +
    ' attempts INTEGER NOT NULL DEFAULT 0, error_message TEXT,' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');' +
    "CREATE INDEX IF NOT EXISTS idx_vacancy_ai_jobs_queue ON vacancy_ai_jobs(status, id);" +
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_vacancy_ai_jobs_one_active ON vacancy_ai_jobs(request_id) WHERE status IN ('QUEUED', 'RUNNING');"
  );
  AddColumnIfMissing(db, 'vacancy_ai_jobs', 'progress_text', "TEXT NOT NULL DEFAULT ''");
  AddColumnIfMissing(db, 'vacancy_ai_jobs', 'progress_mode', "TEXT NOT NULL DEFAULT 'STAGED' CHECK (progress_mode IN ('STREAMING', 'STAGED'))");
  const HadAssessmentScope = ColumnExists(db, 'vacancy_rubric', 'assessment_scope');
  AddColumnIfMissing(db, 'vacancy_rubric', 'assessment_scope', "TEXT NOT NULL DEFAULT 'CV' CHECK (assessment_scope IN ('CV', 'INTERVIEW'))");
  if (!HadAssessmentScope) {
    const requestRows = db.prepare('SELECT DISTINCT request_id AS requestId FROM vacancy_rubric').all();
    const countSkills = db.prepare("SELECT COUNT(*) AS count FROM requisition_skills WHERE request_id = ? AND category = 'MUST_HAVE'");
    const setLegacyScope = db.prepare("UPDATE vacancy_rubric SET assessment_scope = CASE WHEN position < ? THEN 'CV' ELSE 'INTERVIEW' END WHERE request_id = ?");
    requestRows.forEach((row) => setLegacyScope.run(countSkills.get(row.requestId).count, row.requestId));
  }
  db.exec("UPDATE vacancy_ai_jobs SET status = 'QUEUED', progress_text = '', progress_mode = 'STAGED', updated_at = datetime('now') WHERE status = 'RUNNING';");
  const statements = {
    advert: db.prepare('SELECT request_id AS requestId, advert_text AS advertText, status, published_at AS publishedAt, updated_at AS updatedAt FROM vacancy_adverts WHERE request_id = ?'),
    saveAdvert: db.prepare("INSERT INTO vacancy_adverts (request_id, advert_text, status) VALUES (?, ?, 'DRAFT') ON CONFLICT(request_id) DO UPDATE SET advert_text = excluded.advert_text, updated_at = datetime('now') WHERE vacancy_adverts.status = 'DRAFT'"),
    editAdvert: db.prepare("UPDATE vacancy_adverts SET advert_text = ?, updated_at = datetime('now') WHERE request_id = ?"),
    publishAdvert: db.prepare("UPDATE vacancy_adverts SET status = 'PUBLISHED', published_at = datetime('now'), updated_at = datetime('now') WHERE request_id = ? AND status = 'DRAFT'"),
    listPublished: db.prepare("SELECT r.id, r.job_title AS jobTitle, r.seniority, r.location, r.work_arrangement AS workArrangement, r.positions, v.advert_text AS advertText, v.published_at AS publishedAt FROM vacancy_adverts v JOIN hiring_requests r ON r.id = v.request_id WHERE v.status = 'PUBLISHED' AND r.status = 'VACANCY_OPEN' ORDER BY v.published_at DESC, r.id DESC"),
    findPublished: db.prepare("SELECT r.id, r.job_title AS jobTitle, r.seniority, r.location, r.work_arrangement AS workArrangement, r.positions FROM vacancy_adverts v JOIN hiring_requests r ON r.id = v.request_id WHERE v.request_id = ? AND v.status = 'PUBLISHED' AND r.status = 'VACANCY_OPEN'"),
    listRubric: db.prepare('SELECT id, name, category, weight, score_descriptions AS scoreDescriptions, position, assessment_scope AS assessmentScope FROM vacancy_rubric WHERE request_id = ? ORDER BY position, id'),
    deleteRubric: db.prepare('DELETE FROM vacancy_rubric WHERE request_id = ?'),
    insertRubric: db.prepare('INSERT INTO vacancy_rubric (request_id, name, category, weight, score_descriptions, position, assessment_scope) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    enqueue: db.prepare("INSERT INTO vacancy_ai_jobs (request_id, requested_by, status) VALUES (?, ?, 'QUEUED')"),
    nextJob: db.prepare("SELECT id, request_id AS requestId, requested_by AS requestedBy, attempts FROM vacancy_ai_jobs WHERE status = 'QUEUED' ORDER BY id LIMIT 1"),
    claim: db.prepare("UPDATE vacancy_ai_jobs SET status = 'RUNNING', attempts = attempts + 1, progress_text = '', progress_mode = 'STAGED', updated_at = datetime('now') WHERE id = ? AND status = 'QUEUED'"),
    finish: db.prepare("UPDATE vacancy_ai_jobs SET status = 'COMPLETED', error_message = NULL, progress_text = '', progress_mode = 'STAGED', updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    retry: db.prepare("UPDATE vacancy_ai_jobs SET status = 'QUEUED', error_message = ?, progress_text = '', progress_mode = 'STAGED', updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    fail: db.prepare("UPDATE vacancy_ai_jobs SET status = 'FAILED', error_message = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    progress: db.prepare("UPDATE vacancy_ai_jobs SET progress_text = ?, progress_mode = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    latest: db.prepare('SELECT id, status, attempts, error_message AS errorMessage, progress_text AS progressText, progress_mode AS progressMode FROM vacancy_ai_jobs WHERE request_id = ? ORDER BY id DESC LIMIT 1'),
  };

  // I return a safe plain object for the advert associated with one requisition.
  function GetAdvert(id) { const row = statements.advert.get(id); return row ? Object.assign({}, row) : null; }
  // I save a draft only while it remains a draft, so an AI response cannot overwrite a published advert.
  function SaveDraft(id, text) { return RunInTransaction(db, () => { statements.saveAdvert.run(id, text); return GetAdvert(id); }); }
  // I replace the complete rubric atomically, so a partial edit is never visible.
  function SaveRubric(id, rubric) { return RunInTransaction(db, () => { statements.deleteRubric.run(id); rubric.forEach((item, index) => statements.insertRubric.run(id, item.name, item.category, item.weight, JSON.stringify(item.scoreDescriptions), index, item.assessmentScope === 'INTERVIEW' ? 'INTERVIEW' : 'CV')); return { ok: true }; }); }
  // I create a vacancy advert job in SQLite so it survives a restart.
  function EnqueueAdvert(id, userId) { return Number(statements.enqueue.run(id, userId).lastInsertRowid); }
  // I claim the oldest queued advert job exactly once.
  function ClaimAdvertJob() { const job = statements.nextJob.get(); if (!job) return null; if (!Number(statements.claim.run(job.id).changes)) return null; return Object.assign({}, job, { attempts: job.attempts + 1 }); }

  // I publish the advert and change the requisition status in one transaction, so public visibility cannot get ahead of workflow history.
  function PublishVacancy(id, actorId) {
    return RunInTransaction(db, () => {
      const changed = db.prepare("UPDATE hiring_requests SET status = 'VACANCY_OPEN', updated_at = datetime('now') WHERE id = ? AND status = 'REQUIREMENTS_REVIEW'").run(id);
      if (Number(changed.changes) === 0) return { ok: false };
      const published = statements.publishAdvert.run(id);
      if (Number(published.changes) === 0) throw new Error('The advert could not be published.');
      db.prepare("INSERT INTO hiring_request_events (request_id, actor_id, event_type, from_status, to_status, comment) VALUES (?, ?, 'VACANCY_PUBLISHED', 'REQUIREMENTS_REVIEW', 'VACANCY_OPEN', NULL)").run(id, actorId);
      return { ok: true };
    });
  }

  return {
    GetAdvert,
    SaveDraft,
    EditAdvert(text, id) { return Number(statements.editAdvert.run(text, id).changes) > 0; },
    PublishAdvert(id) { return Number(statements.publishAdvert.run(id).changes) > 0; },
    PublishVacancy,
    ListPublished() { return statements.listPublished.all().map((row) => Object.assign({}, row)); },
    FindPublicVacancy(id) { const row = statements.findPublished.get(id); return row ? Object.assign({}, row) : null; },
    ListRubric(id) { return statements.listRubric.all(id).map((row) => Object.assign({}, row, { scoreDescriptions: JSON.parse(row.scoreDescriptions) })); },
    SaveRubric,
    EnqueueAdvert,
    ClaimAdvertJob,
    UpdateAdvertProgress(id, text, mode) { statements.progress.run(String(text || '').slice(0, 12000), mode === 'STREAMING' ? 'STREAMING' : 'STAGED', id); },
    FinishAdvertJob(id) { statements.finish.run(id); },
    RetryAdvertJob(id, message) { statements.retry.run(message, id); },
    FailAdvertJob(id, message) { statements.fail.run(message, id); },
    LatestAdvertJob(id) { const row = statements.latest.get(id); return row ? Object.assign({}, row) : null; },
  };
}

module.exports = { CreateVacancyStore };
