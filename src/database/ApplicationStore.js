'use strict';

const { RunInTransaction } = require('./Transactions');
const { AddColumnIfMissing } = require('./SchemaHelpers');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');

// I keep candidate identity and application status separate from the anonymous assessment profile.
function CreateApplicationStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS vacancy_applications (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' request_id INTEGER NOT NULL REFERENCES hiring_requests(id) ON DELETE CASCADE,' +
    ' candidate_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,' +
    ' cv_original_name TEXT NOT NULL,' +
    ' cv_storage_path TEXT NOT NULL,' +
    ' cv_mime_type TEXT NOT NULL CHECK (cv_mime_type IN (\'application/pdf\', \'application/vnd.openxmlformats-officedocument.wordprocessingml.document\')),' +
    ' cv_text TEXT NOT NULL,' +
    " status TEXT NOT NULL DEFAULT '" + ApplicationStatuses.RECEIVED + "' CHECK (status IN ('" + ApplicationStatuses.RECEIVED + "'))," +
    " submitted_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    ' UNIQUE(candidate_id, request_id)' +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_vacancy_applications_candidate ON vacancy_applications(candidate_id, submitted_at DESC);'
  );

  // I add internal assessment and retention fields without rebuilding the table that already holds candidate applications.
  AddColumnIfMissing(db, 'vacancy_applications', 'assessment_status', "TEXT NOT NULL DEFAULT 'PENDING' CHECK (assessment_status IN ('PENDING', 'RUNNING', 'ASSESSED', 'MANUAL_REVIEW', 'FAILED', 'EXPIRED'))");
  AddColumnIfMissing(db, 'vacancy_applications', 'assessment_error', 'TEXT');
  AddColumnIfMissing(db, 'vacancy_applications', 'cv_retention_deleted_at', 'TEXT');

  db.exec(
    'CREATE TABLE IF NOT EXISTS application_ai_jobs (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL UNIQUE REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    " status TEXT NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'))," +
    ' attempts INTEGER NOT NULL DEFAULT 0,' +
    ' error_message TEXT,' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    " updated_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_application_ai_jobs_queue ON application_ai_jobs(status, id);' +
    'CREATE TABLE IF NOT EXISTS application_profiles (' +
    ' application_id INTEGER PRIMARY KEY REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' profile_json TEXT NOT NULL,' +
    ' judgements_json TEXT NOT NULL,' +
    ' must_have_coverage REAL NOT NULL,' +
    ' overall_score REAL NOT NULL,' +
    " assessed_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');' +
    'CREATE TABLE IF NOT EXISTS application_identity_access_audit (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' actor_id INTEGER NOT NULL REFERENCES users(id),' +
    ' access_reason TEXT NOT NULL,' +
    " accessed_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_application_identity_audit_application ON application_identity_access_audit(application_id, accessed_at DESC);'
  );

  // I put interrupted assessment jobs back in the queue and recover any applications that were pending before this phase.
  db.exec("UPDATE application_ai_jobs SET status = 'QUEUED', updated_at = datetime('now') WHERE status = 'RUNNING';");
  db.exec(
    "INSERT INTO application_ai_jobs (application_id, status) " +
    "SELECT a.id, 'QUEUED' FROM vacancy_applications a " +
    "WHERE a.assessment_status = 'PENDING' AND a.cv_retention_deleted_at IS NULL " +
    'AND NOT EXISTS (SELECT 1 FROM application_ai_jobs j WHERE j.application_id = a.id);'
  );

  const statements = {
    insert: db.prepare(
      'INSERT INTO vacancy_applications (request_id, candidate_id, cv_original_name, cv_storage_path, cv_mime_type, cv_text, assessment_status, assessment_error)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    insertJob: db.prepare("INSERT INTO application_ai_jobs (application_id, status) VALUES (?, 'QUEUED')"),
    listForCandidate: db.prepare(
      'SELECT a.id, a.request_id AS vacancyId, r.job_title AS jobTitle, r.seniority, r.location,' +
      ' a.status, a.submitted_at AS submittedAt FROM vacancy_applications a' +
      ' JOIN hiring_requests r ON r.id = a.request_id WHERE a.candidate_id = ? ORDER BY a.submitted_at DESC, a.id DESC'
    ),
    findForCandidate: db.prepare('SELECT id FROM vacancy_applications WHERE candidate_id = ? AND request_id = ?'),
    nextAssessment: db.prepare("SELECT id, application_id AS applicationId, attempts FROM application_ai_jobs WHERE status = 'QUEUED' ORDER BY id LIMIT 1"),
    claimAssessment: db.prepare("UPDATE application_ai_jobs SET status = 'RUNNING', attempts = attempts + 1, updated_at = datetime('now') WHERE id = ? AND status = 'QUEUED'"),
    markRunning: db.prepare("UPDATE vacancy_applications SET assessment_status = 'RUNNING', assessment_error = NULL WHERE id = ? AND assessment_status = 'PENDING'"),
    assessmentInput: db.prepare(
      'SELECT id AS applicationId, request_id AS requestId, cv_text AS cvText, assessment_status AS assessmentStatus,' +
      ' cv_retention_deleted_at AS cvRetentionDeletedAt FROM vacancy_applications WHERE id = ?'
    ),
    saveProfile: db.prepare(
      'INSERT INTO application_profiles (application_id, profile_json, judgements_json, must_have_coverage, overall_score)' +
      ' VALUES (?, ?, ?, ?, ?) ON CONFLICT(application_id) DO UPDATE SET profile_json = excluded.profile_json,' +
      ' judgements_json = excluded.judgements_json, must_have_coverage = excluded.must_have_coverage,' +
      " overall_score = excluded.overall_score, assessed_at = datetime('now')"
    ),
    markAssessed: db.prepare("UPDATE vacancy_applications SET assessment_status = 'ASSESSED', assessment_error = NULL WHERE id = ? AND cv_retention_deleted_at IS NULL AND cv_text <> ''"),
    completeJob: db.prepare("UPDATE application_ai_jobs SET status = 'COMPLETED', error_message = NULL, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    manualReview: db.prepare("UPDATE vacancy_applications SET assessment_status = 'MANUAL_REVIEW', assessment_error = ? WHERE id = ? AND cv_retention_deleted_at IS NULL"),
    retryJob: db.prepare("UPDATE application_ai_jobs SET status = 'QUEUED', error_message = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    resetPending: db.prepare("UPDATE vacancy_applications SET assessment_status = 'PENDING', assessment_error = ? WHERE id = ? AND assessment_status = 'RUNNING'"),
    failJob: db.prepare("UPDATE application_ai_jobs SET status = 'FAILED', error_message = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    markFailed: db.prepare("UPDATE vacancy_applications SET assessment_status = 'FAILED', assessment_error = ? WHERE id = ? AND assessment_status = 'RUNNING'"),
    listAssessments: db.prepare(
      'SELECT a.id AS applicationId, p.profile_json AS profileJson, p.judgements_json AS judgementsJson,' +
      ' p.must_have_coverage AS mustHaveCoverage, p.overall_score AS overallScore, p.assessed_at AS assessedAt' +
      ' FROM vacancy_applications a JOIN application_profiles p ON p.application_id = a.id' +
      " WHERE a.request_id = ? AND a.assessment_status = 'ASSESSED' ORDER BY a.id"
    ),
    listExpired: db.prepare(
      'SELECT a.id, a.cv_storage_path AS storagePath FROM vacancy_applications a' +
      ' JOIN hiring_requests r ON r.id = a.request_id' +
      " WHERE r.closed_at IS NOT NULL AND datetime(r.closed_at, '+12 months') <= datetime('now')" +
      " AND a.cv_retention_deleted_at IS NULL AND (a.cv_storage_path <> '' OR a.cv_text <> '' OR EXISTS (SELECT 1 FROM application_profiles p WHERE p.application_id = a.id))"
    ),
    deleteProfile: db.prepare('DELETE FROM application_profiles WHERE application_id = ?'),
    clearCv: db.prepare("UPDATE vacancy_applications SET cv_original_name = '', cv_storage_path = '', cv_text = '', cv_retention_deleted_at = datetime('now'), assessment_status = 'EXPIRED', assessment_error = NULL WHERE id = ?"),
    expireJobs: db.prepare("UPDATE application_ai_jobs SET status = 'FAILED', error_message = 'CV retention period expired.', updated_at = datetime('now') WHERE application_id = ? AND status IN ('QUEUED', 'RUNNING')"),
    auditIdentity: db.prepare('INSERT INTO application_identity_access_audit (application_id, actor_id, access_reason) VALUES (?, ?, ?)'),
  };

  // I save the candidate's application and its durable assessment job together, so neither can be left half-created.
  function CreateApplication(application) {
    try {
      return RunInTransaction(db, () => {
        const assessmentStatus = application.assessmentStatus || 'PENDING';
        const result = statements.insert.run(
          application.requestId, application.candidateId, application.originalName, application.storagePath,
          application.mimeType, application.extractedText || '', assessmentStatus, application.assessmentError || null
        );
        const id = Number(result.lastInsertRowid);
        if (assessmentStatus === 'PENDING') statements.insertJob.run(id);
        return { ok: true, id };
      });
    } catch (error) {
      if (/UNIQUE constraint failed: vacancy_applications\.candidate_id, vacancy_applications\.request_id/i.test(String(error.message))) {
        return { ok: false, reason: 'duplicate' };
      }
      throw error;
    }
  }

  // I atomically claim one queued assessment and mark its application as running.
  function ClaimNextAssessment() {
    return RunInTransaction(db, () => {
      const job = statements.nextAssessment.get();
      if (!job) return null;
      if (Number(statements.claimAssessment.run(job.id).changes) === 0) return null;
      statements.markRunning.run(job.applicationId);
      return Object.assign({}, job, { attempts: job.attempts + 1 });
    });
  }

  // I return only the text and vacancy reference needed for assessment, never the candidate identity or original file name.
  function FindAssessmentInput(applicationId) {
    const row = statements.assessmentInput.get(applicationId);
    return row ? Object.assign({}, row) : null;
  }

  // I save the anonymous profile, evidence and deterministic scores together before completing the queue job.
  function SaveAssessment(job, profile, judgements, scores) {
    return RunInTransaction(db, () => {
      const changed = statements.markAssessed.run(job.applicationId);
      if (Number(changed.changes) === 0) throw new Error('The CV has expired or is no longer available for assessment.');
      statements.saveProfile.run(job.applicationId, JSON.stringify(profile), JSON.stringify(judgements), scores.mustHaveCoverage, scores.overallScore);
      statements.completeJob.run(job.id);
      return { ok: true };
    });
  }

  // I stop assessment without a score when redaction or readable evidence is not safe enough for AI processing.
  function SetManualReview(job, message) {
    return RunInTransaction(db, () => {
      statements.manualReview.run(String(message || 'Manual review is required.').slice(0, 300), job.applicationId);
      statements.completeJob.run(job.id);
      return { ok: true };
    });
  }

  // I keep temporary provider failures retryable using the existing queue backoff policy.
  function RetryAssessment(job, message) {
    return RunInTransaction(db, () => {
      statements.retryJob.run(String(message || 'Temporary AI failure.').slice(0, 300), job.id);
      statements.resetPending.run(String(message || 'Temporary AI failure.').slice(0, 300), job.applicationId);
    });
  }

  // I record a final provider or configuration failure without creating an unsupported score.
  function FailAssessment(job, message) {
    return RunInTransaction(db, () => {
      statements.failJob.run(String(message || 'AI assessment failed.').slice(0, 300), job.id);
      statements.markFailed.run(String(message || 'AI assessment failed.').slice(0, 300), job.applicationId);
    });
  }

  return {
    CreateApplication,
    ClaimNextAssessment,
    FindAssessmentInput,
    SaveAssessment,
    SetManualReview,
    RetryAssessment,
    FailAssessment,
    // I list the candidate's own status cards without returning private CV or assessment fields.
    ListForCandidate(candidateId) { return statements.listForCandidate.all(candidateId).map((row) => Object.assign({}, row)); },
    // I check for a duplicate before doing expensive extraction work.
    HasApplication(candidateId, requestId) { return Boolean(statements.findForCandidate.get(candidateId, requestId)); },
    // I return anonymised profiles and evidence only; the application identity is not joined into this result.
    ListAssessmentsForVacancy(requestId) {
      return statements.listAssessments.all(requestId).map((row) => ({
        applicationId: row.applicationId,
        profile: JSON.parse(row.profileJson),
        judgements: JSON.parse(row.judgementsJson),
        mustHaveCoverage: row.mustHaveCoverage,
        overallScore: row.overallScore,
        assessedAt: row.assessedAt,
      }));
    },
    // I find only applications whose vacancy has been closed for at least twelve months.
    ListExpiredCvArtifacts() { return statements.listExpired.all().map((row) => Object.assign({}, row)); },
    // I clear the CV file, its original name, extracted text and anonymous profile but keep the application identity record.
    DeleteCvArtifacts(applicationId) {
      return RunInTransaction(db, () => {
        statements.deleteProfile.run(applicationId);
        statements.clearCv.run(applicationId);
        statements.expireJobs.run(applicationId);
        return { ok: true };
      });
    },
    // I leave an audit record whenever a later authorised workflow reveals an application's identity.
    RecordIdentityAccess(applicationId, actorId, reason) {
      const cleanReason = String(reason || '').trim().slice(0, 300);
      if (!cleanReason) throw new Error('An identity access reason is required.');
      statements.auditIdentity.run(applicationId, actorId, cleanReason);
    },
  };
}

module.exports = { CreateApplicationStore };
