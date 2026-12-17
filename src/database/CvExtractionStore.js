'use strict';

const { RunInTransaction } = require('./Transactions');
const { NotDeferredCondition } = require('./JobSchedule');
const { CreateSecurityFlagStore } = require('./SecurityFlagStore');

// One row per application whose CV is read by the worker. It holds the state of that work and a diagnostics record
// with counts and names only: never CV text, never a person's name. It is a side table, so the applications table
// and its CHECK rules stay exactly as they were.
function EnsureExtractionTable(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS application_extractions (' +
    ' application_id INTEGER PRIMARY KEY REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    " status TEXT NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'MANUAL_REVIEW'))," +
    ' attempts INTEGER NOT NULL DEFAULT 0,' +
    ' file_type TEXT,' +
    ' page_count INTEGER,' +
    ' total_characters INTEGER,' +
    ' ocr_pages INTEGER,' +
    ' pages_json TEXT,' +
    " warnings_json TEXT NOT NULL DEFAULT '[]'," +
    ' failure_category TEXT,' +
    ' failure_message TEXT,' +
    ' anonymisation_status TEXT,' +
    ' duration_ms INTEGER,' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    " updated_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    ' completed_at TEXT' +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_application_extractions_queue ON application_extractions(status, application_id);'
  );
}

function ReadJson(text, fallback) {
  try { return JSON.parse(text); } catch (error) { return fallback; }
}

function CreateCvExtractionStore(db) {
  EnsureExtractionTable(db);
  const securityFlags = CreateSecurityFlagStore(db);
  // A job that was running when the server stopped goes back in the queue.
  db.exec("UPDATE application_extractions SET status = 'QUEUED', updated_at = datetime('now') WHERE status = 'RUNNING';");

  const statements = {
    next: db.prepare(
      'SELECT e.application_id AS applicationId, e.attempts FROM application_extractions e' +
      ' JOIN vacancy_applications a ON a.id = e.application_id' +
      " WHERE e.status = 'QUEUED' AND a.cv_retention_deleted_at IS NULL AND " + NotDeferredCondition('CV_EXTRACTION', 'e.application_id') +
      ' ORDER BY e.application_id LIMIT 1'
    ),
    claim: db.prepare("UPDATE application_extractions SET status = 'RUNNING', attempts = attempts + 1, updated_at = datetime('now') WHERE application_id = ? AND status = 'QUEUED'"),
    findFile: db.prepare('SELECT cv_storage_path AS storagePath, cv_mime_type AS mimeType, cv_retention_deleted_at AS cvRetentionDeletedAt FROM vacancy_applications WHERE id = ?'),
    saveText: db.prepare("UPDATE vacancy_applications SET cv_text = ? WHERE id = ? AND assessment_status = 'PENDING' AND cv_retention_deleted_at IS NULL"),
    queueAssessment: db.prepare("INSERT INTO application_ai_jobs (application_id, status) VALUES (?, 'QUEUED') ON CONFLICT(application_id) DO NOTHING"),
    markManualReview: db.prepare("UPDATE vacancy_applications SET assessment_status = 'MANUAL_REVIEW', assessment_error = ? WHERE id = ? AND assessment_status = 'PENDING' AND cv_retention_deleted_at IS NULL"),
    finish: db.prepare(
      "UPDATE application_extractions SET status = ?, file_type = ?, page_count = ?, total_characters = ?, ocr_pages = ?, pages_json = ?, warnings_json = ?," +
      " failure_category = ?, failure_message = ?, duration_ms = ?, updated_at = datetime('now'), completed_at = datetime('now') WHERE application_id = ?"
    ),
    requeue: db.prepare("UPDATE application_extractions SET status = 'QUEUED', failure_category = ?, failure_message = ?, updated_at = datetime('now') WHERE application_id = ? AND status = 'RUNNING'"),
    setAnonymisation: db.prepare("UPDATE application_extractions SET anonymisation_status = ?, updated_at = datetime('now') WHERE application_id = ?"),
    find: db.prepare('SELECT * FROM application_extractions WHERE application_id = ?'),
    counts: db.prepare("SELECT COALESCE(SUM(status = 'QUEUED'), 0) AS queued, COALESCE(SUM(status = 'RUNNING'), 0) AS running, COALESCE(SUM(status = 'COMPLETED'), 0) AS completed, COALESCE(SUM(status = 'MANUAL_REVIEW'), 0) AS manualReview FROM application_extractions"),
  };

  function Truncate(message) { return String(message || '').slice(0, 300); }

  function SaveDiagnostics(status, diagnostics, category, message, applicationId) {
    const d = diagnostics || {};
    statements.finish.run(status, d.fileType || null, Number.isInteger(d.pageCount) ? d.pageCount : null, Number.isInteger(d.totalCharacters) ? d.totalCharacters : null,
      Number.isInteger(d.ocrPages) ? d.ocrPages : 0, JSON.stringify(d.pages || []), JSON.stringify(d.warnings || []),
      category || null, category ? Truncate(message) : null, Number.isInteger(d.durationMs) ? d.durationMs : null, applicationId);
  }

  return {
    // I claim the oldest queued extraction that is not waiting for a retry.
    ClaimNextExtraction() {
      return RunInTransaction(db, () => {
        const row = statements.next.get();
        if (!row) return null;
        if (Number(statements.claim.run(row.applicationId).changes) === 0) return null;
        return { id: row.applicationId, applicationId: row.applicationId, attempts: row.attempts + 1 };
      });
    },
    FindFile(applicationId) {
      const row = statements.findFile.get(applicationId);
      return row ? Object.assign({}, row) : null;
    },
    // The CV was read and has enough text: I save the text and queue the AI assessment in one step.
    CompleteExtraction(job, result) {
      return RunInTransaction(db, () => {
        if (Number(statements.saveText.run(result.text, job.applicationId).changes) === 0) return { ok: false, reason: 'unavailable' };
        statements.queueAssessment.run(job.applicationId);
        securityFlags.Replace(job.applicationId, result.securityFindings);
        SaveDiagnostics('COMPLETED', result.diagnostics, null, null, job.applicationId);
        return { ok: true };
      });
    },
    // The CV cannot be assessed automatically. A person must read it, and HR sees the specific reason.
    SendToManualReview(job, { category, reason, text, diagnostics, securityFindings }) {
      return RunInTransaction(db, () => {
        if (typeof text === 'string') statements.saveText.run(text, job.applicationId);
        statements.markManualReview.run(Truncate(reason), job.applicationId);
        SaveDiagnostics('MANUAL_REVIEW', diagnostics, category, reason, job.applicationId);
        securityFlags.Replace(job.applicationId, securityFindings);
        return { ok: true };
      });
    },
    // A temporary failure: the job goes back to QUEUED and the shared schedule decides when it runs again.
    RequeueExtraction(job, category, message) {
      statements.requeue.run(category || null, Truncate(message), job.applicationId);
    },
    RecordAnonymisation(applicationId, status) {
      statements.setAnonymisation.run(String(status).slice(0, 30), applicationId);
    },
    ListSecurityFlags(applicationId) {
      return securityFlags.List(applicationId);
    },
    // I return the diagnostics record for one application: counts and names only.
    GetDiagnostics(applicationId) {
      const row = statements.find.get(applicationId);
      if (!row) return null;
      return {
        status: row.status, attempts: row.attempts, fileType: row.file_type, pageCount: row.page_count, totalCharacters: row.total_characters,
        ocrPages: row.ocr_pages, pages: ReadJson(row.pages_json, []), warnings: ReadJson(row.warnings_json, []), failureCategory: row.failure_category,
        failureMessage: row.failure_message, anonymisationStatus: row.anonymisation_status, durationMs: row.duration_ms,
      };
    },
    GetCounts() {
      const row = statements.counts.get();
      return { queued: Number(row.queued), running: Number(row.running), completed: Number(row.completed), manualReview: Number(row.manualReview) };
    },
  };
}

module.exports = { CreateCvExtractionStore, EnsureExtractionTable };
