'use strict';

const { EnsureJobScheduleTable, NotDeferredCondition } = require('./JobSchedule');

const { RunInTransaction } = require('./Transactions');
const { AddColumnIfMissing, ColumnExists, ToSqlList } = require('./SchemaHelpers');
const { DescriptionOrigins, DraftStatuses } = require('../config/RubricDescriptions');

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
  // Each row stores which criteria set it belongs to. Rows saved before this column existed are filled in once:
  // rows read from a CV are skills, and interview rows were always the four general criteria.
  const hadCriteriaSet = ColumnExists(db, 'vacancy_rubric', 'criteria_set');
  AddColumnIfMissing(db, 'vacancy_rubric', 'criteria_set', "TEXT NOT NULL DEFAULT 'SKILLS'");
  if (!hadCriteriaSet) db.exec("UPDATE vacancy_rubric SET criteria_set = 'GENERAL' WHERE assessment_scope = 'INTERVIEW'");
  // Each row also remembers where its descriptions came from and whether an AI draft is waiting for it. Rows that
  // already exist are marked KEPT, because I cannot tell whether HR changed them, and the AI must not guess.
  const hadDescriptionOrigin = ColumnExists(db, 'vacancy_rubric', 'description_origin');
  AddColumnIfMissing(db, 'vacancy_rubric', 'description_origin', "TEXT NOT NULL DEFAULT 'STATIC' CHECK (description_origin IN (" + ToSqlList(Object.values(DescriptionOrigins)) + '))');
  AddColumnIfMissing(db, 'vacancy_rubric', 'draft_status', "TEXT NOT NULL DEFAULT 'NONE' CHECK (draft_status IN (" + ToSqlList(Object.values(DraftStatuses)) + '))');
  AddColumnIfMissing(db, 'vacancy_rubric', 'draft_attempts', 'INTEGER NOT NULL DEFAULT 0');
  if (!hadDescriptionOrigin) db.exec("UPDATE vacancy_rubric SET description_origin = 'KEPT'");
  // A draft that was running when the app stopped goes back into the queue.
  db.exec("UPDATE vacancy_rubric SET draft_status = 'QUEUED' WHERE draft_status = 'RUNNING'");
  db.exec("UPDATE vacancy_ai_jobs SET status = 'QUEUED', progress_text = '', progress_mode = 'STAGED', updated_at = datetime('now') WHERE status = 'RUNNING';");
  EnsureJobScheduleTable(db);
  const statements = {
    advert: db.prepare('SELECT request_id AS requestId, advert_text AS advertText, status, published_at AS publishedAt, updated_at AS updatedAt FROM vacancy_adverts WHERE request_id = ?'),
    saveAdvert: db.prepare("INSERT INTO vacancy_adverts (request_id, advert_text, status) VALUES (?, ?, 'DRAFT') ON CONFLICT(request_id) DO UPDATE SET advert_text = excluded.advert_text, updated_at = datetime('now') WHERE vacancy_adverts.status = 'DRAFT'"),
    editAdvert: db.prepare("UPDATE vacancy_adverts SET advert_text = ?, updated_at = datetime('now') WHERE request_id = ?"),
    publishAdvert: db.prepare("UPDATE vacancy_adverts SET status = 'PUBLISHED', published_at = datetime('now'), updated_at = datetime('now') WHERE request_id = ? AND status = 'DRAFT'"),
    listPublished: db.prepare("SELECT r.id, r.job_title AS jobTitle, r.seniority, r.location, r.work_arrangement AS workArrangement, r.positions, v.advert_text AS advertText, v.published_at AS publishedAt FROM vacancy_adverts v JOIN hiring_requests r ON r.id = v.request_id WHERE v.status = 'PUBLISHED' AND r.status = 'VACANCY_OPEN' ORDER BY v.published_at DESC, r.id DESC"),
    findPublished: db.prepare("SELECT r.id, r.job_title AS jobTitle, r.seniority, r.location, r.work_arrangement AS workArrangement, r.positions FROM vacancy_adverts v JOIN hiring_requests r ON r.id = v.request_id WHERE v.request_id = ? AND v.status = 'PUBLISHED' AND r.status = 'VACANCY_OPEN'"),
    listRubric: db.prepare('SELECT id, name, category, weight, score_descriptions AS scoreDescriptions, position, assessment_scope AS assessmentScope, criteria_set AS criteriaSet, description_origin AS descriptionOrigin, draft_status AS draftStatus, draft_attempts AS draftAttempts FROM vacancy_rubric WHERE request_id = ? ORDER BY position, id'),
    deleteRubric: db.prepare('DELETE FROM vacancy_rubric WHERE request_id = ?'),
    insertRubric: db.prepare('INSERT INTO vacancy_rubric (id, request_id, name, category, weight, score_descriptions, position, assessment_scope, criteria_set, description_origin, draft_status, draft_attempts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    queueStaticDrafts: db.prepare("UPDATE vacancy_rubric SET draft_status = 'QUEUED', draft_attempts = 0 WHERE request_id = ? AND description_origin = 'STATIC' AND draft_status <> 'RUNNING'"),
    queueRowDraft: db.prepare("UPDATE vacancy_rubric SET draft_status = 'QUEUED', draft_attempts = 0 WHERE id = ? AND request_id = ?"),
    nextDraftRequest: db.prepare("SELECT v.request_id AS requestId FROM vacancy_rubric v JOIN hiring_requests r ON r.id = v.request_id WHERE v.draft_status = 'QUEUED' AND r.status = 'REQUIREMENTS_REVIEW' AND " + NotDeferredCondition('RUBRIC', 'v.request_id') + " ORDER BY v.id LIMIT 1"),
    claimDrafts: db.prepare("UPDATE vacancy_rubric SET draft_status = 'RUNNING', draft_attempts = draft_attempts + 1 WHERE request_id = ? AND draft_status = 'QUEUED'"),
    saveDraft: db.prepare("UPDATE vacancy_rubric SET score_descriptions = ?, description_origin = 'AI_DRAFT', draft_status = 'NONE' WHERE id = ? AND name = ? AND draft_status = 'RUNNING'"),
    endDraft: db.prepare("UPDATE vacancy_rubric SET draft_status = ? WHERE id = ? AND draft_status = 'RUNNING'"),
    retryDraft: db.prepare("UPDATE vacancy_rubric SET draft_status = 'QUEUED', draft_attempts = CASE WHEN ? = 1 THEN MAX(0, draft_attempts - 1) ELSE draft_attempts END WHERE id = ? AND draft_status = 'RUNNING'"),
    clearDrafts: db.prepare("UPDATE vacancy_rubric SET draft_status = 'NONE' WHERE request_id = ?"),
    nextRubricPosition: db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS position FROM vacancy_rubric WHERE request_id = ?'),
    enqueue: db.prepare("INSERT INTO vacancy_ai_jobs (request_id, requested_by, status) VALUES (?, ?, 'QUEUED')"),
    nextJob: db.prepare("SELECT id, request_id AS requestId, requested_by AS requestedBy, attempts FROM vacancy_ai_jobs WHERE status = 'QUEUED' AND " + NotDeferredCondition('ADVERT', 'vacancy_ai_jobs.id') + " ORDER BY id LIMIT 1"),
    claim: db.prepare("UPDATE vacancy_ai_jobs SET status = 'RUNNING', attempts = attempts + 1, progress_text = '', progress_mode = 'STAGED', updated_at = datetime('now') WHERE id = ? AND status = 'QUEUED'"),
    finish: db.prepare("UPDATE vacancy_ai_jobs SET status = 'COMPLETED', error_message = NULL, progress_text = '', progress_mode = 'STAGED', updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    retry: db.prepare("UPDATE vacancy_ai_jobs SET status = 'QUEUED', attempts = CASE WHEN ? = 1 THEN MAX(0, attempts - 1) ELSE attempts END, error_message = ?, progress_text = '', progress_mode = 'STAGED', updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    fail: db.prepare("UPDATE vacancy_ai_jobs SET status = 'FAILED', error_message = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    progress: db.prepare("UPDATE vacancy_ai_jobs SET progress_text = ?, progress_mode = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    latest: db.prepare('SELECT id, status, attempts, error_message AS errorMessage, progress_text AS progressText, progress_mode AS progressMode FROM vacancy_ai_jobs WHERE request_id = ? ORDER BY id DESC LIMIT 1'),
  };

  // I return a safe plain object for the advert associated with one requisition.
  function GetAdvert(id) { const row = statements.advert.get(id); return row ? Object.assign({}, row) : null; }
  // I save a draft only while it remains a draft, so an AI response cannot overwrite a published advert.
  function SaveDraft(id, text) { return RunInTransaction(db, () => { statements.saveAdvert.run(id, text); return GetAdvert(id); }); }
  // I write one rubric row. A row that already had an id keeps it, so the browser's copy still points at it after
  // a save. A row without a set gets the one its scope implies.
  function InsertRubricRow(requestId, item, position) {
    const assessmentScope = item.assessmentScope === 'INTERVIEW' ? 'INTERVIEW' : 'CV';
    const criteriaSet = item.criteriaSet || (assessmentScope === 'INTERVIEW' ? 'GENERAL' : 'SKILLS');
    statements.insertRubric.run(item.id || null, requestId, item.name, item.category, item.weight, JSON.stringify(item.scoreDescriptions), position, assessmentScope, criteriaSet,
      item.descriptionOrigin || DescriptionOrigins.STATIC, item.draftStatus || DraftStatuses.NONE, item.draftAttempts || 0);
  }
  // I replace the complete rubric atomically, so a partial edit is never visible.
  function SaveRubric(id, rubric) { return RunInTransaction(db, () => { statements.deleteRubric.run(id); rubric.forEach((item, index) => InsertRubricRow(id, item, index)); return { ok: true }; }); }
  // I add rows after the existing ones and leave those untouched.
  function AppendRubricRows(id, rows) { return RunInTransaction(db, () => { const firstPosition = statements.nextRubricPosition.get(id).position; rows.forEach((item, index) => InsertRubricRow(id, item, firstPosition + index)); return { ok: true }; }); }
  // I take every queued row of one requisition as a single drafting job, so one AI call covers them all.
  function ClaimRubricDrafts() {
    return RunInTransaction(db, () => {
      const next = statements.nextDraftRequest.get();
      if (!next) return null;
      statements.claimDrafts.run(next.requestId);
      const rows = statements.listRubric.all(next.requestId).filter((row) => row.draftStatus === DraftStatuses.RUNNING).map((row) => Object.assign({}, row));
      return { requestId: next.requestId, rows, attempts: Math.max(...rows.map((row) => row.draftAttempts)) };
    });
  }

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
      // A published rubric is final, so any draft still waiting or running is dropped.
      statements.clearDrafts.run(id);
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
    AppendRubricRows,
    QueueStaticRubricDrafts(id) { statements.queueStaticDrafts.run(id); },
    QueueRubricRowDraft(requestId, rowId) { statements.queueRowDraft.run(rowId, requestId); },
    ClaimRubricDrafts,
    // I save one AI draft only if the row is still waiting for it under the same name.
    SaveRubricDraft(rowId, name, descriptions) { return Number(statements.saveDraft.run(JSON.stringify(descriptions), rowId, name).changes) > 0; },
    RetryRubricDraft(rowId, options = {}) { statements.retryDraft.run(options.preserveAttempt ? 1 : 0, rowId); },
    FailRubricDraft(rowId) { statements.endDraft.run(DraftStatuses.FAILED, rowId); },
    EnqueueAdvert,
    ClaimAdvertJob,
    UpdateAdvertProgress(id, text, mode) { statements.progress.run(String(text || '').slice(0, 12000), mode === 'STREAMING' ? 'STREAMING' : 'STAGED', id); },
    FinishAdvertJob(id) { return Number(statements.finish.run(id).changes) === 1; },
    RetryAdvertJob(id, message, options = {}) { statements.retry.run(options.preserveAttempt ? 1 : 0, message, id); },
    FailAdvertJob(id, message) { statements.fail.run(message, id); },
    LatestAdvertJob(id) { const row = statements.latest.get(id); return row ? Object.assign({}, row) : null; },
  };
}

module.exports = { CreateVacancyStore };
