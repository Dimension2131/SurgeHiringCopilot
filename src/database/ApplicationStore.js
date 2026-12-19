'use strict';

const { EnsureManualReviewTables } = require('./ManualReviewStore');

// An application is scored when the AI assessed it, or a person completed a review of it.
const ScoredByPerson = (id) => "EXISTS (SELECT 1 FROM application_manual_reviews m WHERE m.application_id = " + id + " AND m.status = 'COMPLETED')";

const { EnsureJobScheduleTable, NotDeferredCondition } = require('./JobSchedule');

const { RunInTransaction } = require('./Transactions');
const { AddColumnIfMissing, ToSqlList } = require('./SchemaHelpers');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { EnsureExtractionTable } = require('./CvExtractionStore');

const ApplicationStatusList = ToSqlList(Object.values(ApplicationStatuses));

// Describes the applications table in one place, so the first-run create and the later rebuild cannot drift
// apart. The status CHECK lists every stage in ApplicationStatuses.
function ApplicationTableDefinition(tableName) {
  return (
    'CREATE TABLE IF NOT EXISTS ' + tableName + ' (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' request_id INTEGER NOT NULL REFERENCES hiring_requests(id) ON DELETE CASCADE,' +
    ' candidate_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,' +
    ' cv_original_name TEXT NOT NULL,' +
    ' cv_storage_path TEXT NOT NULL,' +
    ' cv_mime_type TEXT NOT NULL CHECK (cv_mime_type IN (\'application/pdf\', \'application/vnd.openxmlformats-officedocument.wordprocessingml.document\')),' +
    ' cv_text TEXT NOT NULL,' +
    " status TEXT NOT NULL DEFAULT '" + ApplicationStatuses.RECEIVED + "' CHECK (status IN (" + ApplicationStatusList + "))," +
    " submitted_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    ' UNIQUE(candidate_id, request_id)' +
    ');'
  );
}

// The columns copied across when the table is rebuilt. Columns added later come through AddColumnIfMissing.
const ApplicationColumnsToCopy = [
  'id', 'request_id', 'candidate_id', 'cv_original_name', 'cv_storage_path', 'cv_mime_type', 'cv_text', 'status',
  'submitted_at', 'assessment_status', 'assessment_error', 'cv_retention_deleted_at', 'shortlisted_by', 'shortlisted_at',
  'rejection_recommended_by', 'rejection_reason', 'rejection_recommended_at', 'rejection_previous_status',
  'rejection_decided_by', 'rejection_decided_at', 'rejection_decision_note', 'submitted_name', 'rejection_held_at',
].join(', ');

// SQLite cannot change a CHECK rule in place, so when an older table does not allow every current stage the
// table is rebuilt: make the new table, copy every row, drop the old one and rename. The swap is one transaction, so
// a failure leaves the old table untouched. Every row keeps its id and its status. Foreign keys are switched
// off during the swap (that setting can only change outside a transaction) and every link is checked before committing.
function UpgradeApplicationStatusRule(db) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'vacancy_applications'").get();
  if (!table || Object.values(ApplicationStatuses).every((status) => table.sql.includes("'" + status + "'"))) return;
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    RunInTransaction(db, () => {
      db.exec('DROP TABLE IF EXISTS vacancy_applications_upgrade;');
      db.exec(ApplicationTableDefinition('vacancy_applications_upgrade'));
      AddUpgradeColumns(db, 'vacancy_applications_upgrade');
      db.exec('INSERT INTO vacancy_applications_upgrade (' + ApplicationColumnsToCopy + ') SELECT ' + ApplicationColumnsToCopy + ' FROM vacancy_applications;');
      db.exec('DROP TABLE vacancy_applications;');
      db.exec('ALTER TABLE vacancy_applications_upgrade RENAME TO vacancy_applications;');
      db.exec('CREATE INDEX IF NOT EXISTS idx_vacancy_applications_candidate ON vacancy_applications(candidate_id, submitted_at DESC);');
      if (db.prepare('PRAGMA foreign_key_check').all().length > 0) {
        throw new Error('Upgrading the vacancy_applications table would break links between tables, so nothing was changed.');
      }
      return { ok: true };
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

// Adds the columns that were not in the very first version of the table. It runs on the live table and on the
// rebuilt one, so both always end up with the same columns.
function AddUpgradeColumns(db, tableName) {
  AddColumnIfMissing(db, tableName, 'assessment_status', "TEXT NOT NULL DEFAULT 'PENDING' CHECK (assessment_status IN ('PENDING', 'RUNNING', 'ASSESSED', 'MANUAL_REVIEW', 'FAILED', 'EXPIRED'))");
  AddColumnIfMissing(db, tableName, 'assessment_error', 'TEXT');
  AddColumnIfMissing(db, tableName, 'cv_retention_deleted_at', 'TEXT');
  AddColumnIfMissing(db, tableName, 'shortlisted_by', 'INTEGER REFERENCES users(id)');
  AddColumnIfMissing(db, tableName, 'shortlisted_at', 'TEXT');
  AddColumnIfMissing(db, tableName, 'rejection_recommended_by', 'INTEGER REFERENCES users(id)');
  AddColumnIfMissing(db, tableName, 'rejection_reason', 'TEXT');
  AddColumnIfMissing(db, tableName, 'rejection_recommended_at', 'TEXT');
  AddColumnIfMissing(db, tableName, 'rejection_previous_status', 'TEXT');
  AddColumnIfMissing(db, tableName, 'rejection_decided_by', 'INTEGER REFERENCES users(id)');
  AddColumnIfMissing(db, tableName, 'rejection_decided_at', 'TEXT');
  AddColumnIfMissing(db, tableName, 'rejection_decision_note', 'TEXT');
  // The candidate's name as it was when they applied, so a later rename does not change past applications.
  AddColumnIfMissing(db, tableName, 'submitted_name', 'TEXT');
  // Set while the Project Lead is holding a rejection until the vacancy closes. The stage stays REJECTION_RECOMMENDED.
  AddColumnIfMissing(db, tableName, 'rejection_held_at', 'TEXT');
}

// Keeps candidate identity and application status separate from the anonymous assessment profile.
function CreateApplicationStore(db) {
  db.exec(ApplicationTableDefinition('vacancy_applications'));
  db.exec('CREATE INDEX IF NOT EXISTS idx_vacancy_applications_candidate ON vacancy_applications(candidate_id, submitted_at DESC);');
  AddUpgradeColumns(db, 'vacancy_applications');
  UpgradeApplicationStatusRule(db);
  // Names could not be changed before this column existed, so the account name is the name they applied with.
  db.exec('UPDATE vacancy_applications SET submitted_name = (SELECT u.display_name FROM users u WHERE u.id = vacancy_applications.candidate_id) WHERE submitted_name IS NULL;');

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

  // Records which model, prompt version and thinking level produced each assessment. Old rows keep the empty default.
  AddColumnIfMissing(db, 'application_profiles', 'ai_model', "TEXT NOT NULL DEFAULT ''");
  AddColumnIfMissing(db, 'application_profiles', 'prompt_version', "TEXT NOT NULL DEFAULT ''");
  AddColumnIfMissing(db, 'application_profiles', 'thinking_level', "TEXT NOT NULL DEFAULT ''");

  // Puts interrupted assessment jobs back in the queue and recover any applications that were pending before this phase.
  db.exec("UPDATE application_ai_jobs SET status = 'QUEUED', updated_at = datetime('now') WHERE status = 'RUNNING';");
  EnsureExtractionTable(db);
  // A CV still waiting to be read by the extraction worker has no text yet, so it must not get an assessment job
  // until the worker has finished reading it.
  db.exec(
    "INSERT INTO application_ai_jobs (application_id, status) " +
    "SELECT a.id, 'QUEUED' FROM vacancy_applications a " +
    "WHERE a.assessment_status = 'PENDING' AND a.cv_retention_deleted_at IS NULL " +
    "AND NOT EXISTS (SELECT 1 FROM application_extractions x WHERE x.application_id = a.id AND x.status IN ('QUEUED', 'RUNNING')) " +
    'AND NOT EXISTS (SELECT 1 FROM application_ai_jobs j WHERE j.application_id = a.id);'
  );

  EnsureJobScheduleTable(db);
  EnsureManualReviewTables(db);
  const statements = {
    insert: db.prepare(
      'INSERT INTO vacancy_applications (request_id, candidate_id, cv_original_name, cv_storage_path, cv_mime_type, cv_text, assessment_status, assessment_error, submitted_name)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT display_name FROM users WHERE id = ?))'
    ),
    insertJob: db.prepare("INSERT INTO application_ai_jobs (application_id, status) VALUES (?, 'QUEUED')"),
    insertExtraction: db.prepare("INSERT INTO application_extractions (application_id, status) VALUES (?, 'QUEUED')"),
    expireExtraction: db.prepare("UPDATE application_extractions SET status = 'MANUAL_REVIEW', failure_category = 'CV_EXPIRED', failure_message = 'CV retention period expired.', updated_at = datetime('now') WHERE application_id = ? AND status IN ('QUEUED', 'RUNNING')"),
    listForCandidate: db.prepare(
      'SELECT a.id, a.request_id AS vacancyId, r.job_title AS jobTitle, r.seniority, r.location,' +
      ' a.status, a.submitted_at AS submittedAt FROM vacancy_applications a' +
      ' JOIN hiring_requests r ON r.id = a.request_id WHERE a.candidate_id = ? ORDER BY a.submitted_at DESC, a.id DESC'
    ),
    findForCandidate: db.prepare('SELECT id FROM vacancy_applications WHERE candidate_id = ? AND request_id = ?'),
    nextAssessment: db.prepare("SELECT id, application_id AS applicationId, attempts FROM application_ai_jobs WHERE status = 'QUEUED' AND " + NotDeferredCondition('APPLICATION', 'application_ai_jobs.id') + " ORDER BY id LIMIT 1"),
    claimAssessment: db.prepare("UPDATE application_ai_jobs SET status = 'RUNNING', attempts = attempts + 1, updated_at = datetime('now') WHERE id = ? AND status = 'QUEUED'"),
    markRunning: db.prepare("UPDATE vacancy_applications SET assessment_status = 'RUNNING', assessment_error = NULL WHERE id = ? AND assessment_status = 'PENDING'"),
    assessmentInput: db.prepare(
      'SELECT id AS applicationId, request_id AS requestId, cv_text AS cvText, assessment_status AS assessmentStatus,' +
      ' cv_retention_deleted_at AS cvRetentionDeletedAt FROM vacancy_applications WHERE id = ?'
    ),
    saveProfile: db.prepare(
      'INSERT INTO application_profiles (application_id, profile_json, judgements_json, must_have_coverage, overall_score, ai_model, prompt_version, thinking_level)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(application_id) DO UPDATE SET profile_json = excluded.profile_json,' +
      ' judgements_json = excluded.judgements_json, must_have_coverage = excluded.must_have_coverage,' +
      ' ai_model = excluded.ai_model, prompt_version = excluded.prompt_version, thinking_level = excluded.thinking_level,' +
      " overall_score = excluded.overall_score, assessed_at = datetime('now')"
    ),
    markAssessed: db.prepare("UPDATE vacancy_applications SET assessment_status = 'ASSESSED', assessment_error = NULL WHERE id = ? AND cv_retention_deleted_at IS NULL AND cv_text <> ''"),
    completeJob: db.prepare("UPDATE application_ai_jobs SET status = 'COMPLETED', error_message = NULL, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    manualReview: db.prepare("UPDATE vacancy_applications SET assessment_status = 'MANUAL_REVIEW', assessment_error = ? WHERE id = ? AND cv_retention_deleted_at IS NULL"),
    retryJob: db.prepare("UPDATE application_ai_jobs SET status = 'QUEUED', attempts = CASE WHEN ? = 1 THEN MAX(0, attempts - 1) ELSE attempts END, error_message = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    resetPending: db.prepare("UPDATE vacancy_applications SET assessment_status = 'PENDING', assessment_error = ? WHERE id = ? AND assessment_status = 'RUNNING'"),
    failJob: db.prepare("UPDATE application_ai_jobs SET status = 'FAILED', error_message = ?, updated_at = datetime('now') WHERE id = ? AND status = 'RUNNING'"),
    markFailed: db.prepare("UPDATE vacancy_applications SET assessment_status = 'FAILED', assessment_error = ? WHERE id = ? AND assessment_status = 'RUNNING'"),
    listAssessments: db.prepare(
      'SELECT a.id AS applicationId, a.status AS status, a.rejection_reason AS rejectionReason, a.rejection_held_at AS rejectionHeldAt, p.profile_json AS profileJson, p.judgements_json AS judgementsJson,' +
      ' p.must_have_coverage AS mustHaveCoverage, p.overall_score AS overallScore, p.assessed_at AS assessedAt, p.ai_model AS aiModel, p.prompt_version AS promptVersion, p.thinking_level AS thinkingLevel, ' + ScoredByPerson('a.id') + ' AS scoredByPerson' +
      ' FROM vacancy_applications a JOIN application_profiles p ON p.application_id = a.id' +
      " WHERE a.request_id = ? AND (a.assessment_status = 'ASSESSED' OR " + ScoredByPerson('a.id') + ') ORDER BY a.id'
    ),
    listManualReview: db.prepare(
      "SELECT id AS applicationId, assessment_error AS reason FROM vacancy_applications WHERE request_id = ? AND assessment_status = 'MANUAL_REVIEW' AND NOT " + ScoredByPerson('vacancy_applications.id') + ' ORDER BY id'
    ),
    countUnassessed: db.prepare(
      "SELECT COUNT(*) AS total FROM vacancy_applications WHERE request_id = ? AND assessment_status IN ('PENDING', 'RUNNING', 'FAILED')"
    ),
    assessmentQueueStats: db.prepare(
      "SELECT COALESCE(SUM(CASE WHEN j.status = 'QUEUED' THEN 1 ELSE 0 END), 0) AS queued, " +
      "COALESCE(SUM(CASE WHEN j.status = 'RUNNING' THEN 1 ELSE 0 END), 0) AS running, " +
      "COALESCE(SUM(CASE WHEN j.status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completed, " +
      "COALESCE(SUM(CASE WHEN j.status = 'FAILED' THEN 1 ELSE 0 END), 0) AS failed, " +
      "COALESCE(SUM(CASE WHEN j.status = 'FAILED' AND a.assessment_status = 'FAILED' " +
      "AND a.cv_retention_deleted_at IS NULL AND LENGTH(TRIM(a.cv_text)) > 0 THEN 1 ELSE 0 END), 0) AS retryableFailed, " +
      "COALESCE(SUM(CASE WHEN j.status = 'FAILED' AND NOT (a.assessment_status = 'FAILED' " +
      "AND a.cv_retention_deleted_at IS NULL AND LENGTH(TRIM(a.cv_text)) > 0) THEN 1 ELSE 0 END), 0) AS blockedFailed " +
      "FROM application_ai_jobs j JOIN vacancy_applications a ON a.id = j.application_id"
    ),
    retryableFailedAssessments: db.prepare(
      "SELECT j.id AS jobId, a.id AS applicationId FROM application_ai_jobs j " +
      "JOIN vacancy_applications a ON a.id = j.application_id " +
      "WHERE j.status = 'FAILED' AND a.assessment_status = 'FAILED' " +
      "AND a.cv_retention_deleted_at IS NULL AND LENGTH(TRIM(a.cv_text)) > 0 ORDER BY j.id"
    ),
    resetFailedAssessment: db.prepare(
      "UPDATE vacancy_applications SET assessment_status = 'PENDING', assessment_error = NULL " +
      "WHERE id = ? AND assessment_status = 'FAILED' AND cv_retention_deleted_at IS NULL AND LENGTH(TRIM(cv_text)) > 0"
    ),
    requeueFailedAssessment: db.prepare(
      "UPDATE application_ai_jobs SET status = 'QUEUED', attempts = 0, error_message = NULL, updated_at = datetime('now') " +
      "WHERE id = ? AND status = 'FAILED'"
    ),
    applicationAssessmentStats: db.prepare(
      "SELECT COALESCE(SUM(CASE WHEN assessment_status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pendingApplications, " +
      "COALESCE(SUM(CASE WHEN assessment_status = 'RUNNING' THEN 1 ELSE 0 END), 0) AS runningApplications, " +
      "COALESCE(SUM(CASE WHEN assessment_status = 'ASSESSED' THEN 1 ELSE 0 END), 0) AS assessedApplications, " +
      "COALESCE(SUM(CASE WHEN assessment_status = 'MANUAL_REVIEW' THEN 1 ELSE 0 END), 0) AS manualReviewApplications FROM vacancy_applications"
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
    findForScreening: db.prepare("SELECT id AS applicationId, request_id AS vacancyId, status, CASE WHEN " + ScoredByPerson('vacancy_applications.id') + " THEN 'ASSESSED' ELSE assessment_status END AS assessmentStatus FROM vacancy_applications WHERE id = ?"),
    markShortlisted: db.prepare(
      "UPDATE vacancy_applications SET status = ?, shortlisted_by = ?, shortlisted_at = datetime('now')" +
      " WHERE id = ? AND status = ? AND (assessment_status = 'ASSESSED' OR " + ScoredByPerson('vacancy_applications.id') + ') AND cv_retention_deleted_at IS NULL'
    ),
    findContact: db.prepare('SELECT COALESCE(a.submitted_name, u.display_name) AS name, u.email AS email FROM vacancy_applications a JOIN users u ON u.id = a.candidate_id WHERE a.id = ?'),
    auditIdentity: db.prepare('INSERT INTO application_identity_access_audit (application_id, actor_id, access_reason) VALUES (?, ?, ?)'),
  };

  // Saves the candidate's application and its durable assessment job together, so neither can be left half-created.
  function CreateApplication(application) {
    try {
      return RunInTransaction(db, () => {
        const assessmentStatus = application.assessmentStatus || 'PENDING';
        const result = statements.insert.run(
          application.requestId, application.candidateId, application.originalName, application.storagePath,
          application.mimeType, application.extractedText || '', assessmentStatus, application.assessmentError || null,
          application.candidateId
        );
        const id = Number(result.lastInsertRowid);
        // When the worker still has to read the CV, the extraction row is queued now and the assessment job is
        // created only after the text exists. Otherwise (text already known) the assessment job is queued at once.
        if (assessmentStatus === 'PENDING' && application.awaitExtraction) statements.insertExtraction.run(id);
        else if (assessmentStatus === 'PENDING') statements.insertJob.run(id);
        return { ok: true, id };
      });
    } catch (error) {
      if (/UNIQUE constraint failed: vacancy_applications\.candidate_id, vacancy_applications\.request_id/i.test(String(error.message))) {
        return { ok: false, reason: 'duplicate' };
      }
      throw error;
    }
  }

  // Atomically claim one queued assessment and mark its application as running.
  function ClaimNextAssessment() {
    return RunInTransaction(db, () => {
      const job = statements.nextAssessment.get();
      if (!job) return null;
      if (Number(statements.claimAssessment.run(job.id).changes) === 0) return null;
      statements.markRunning.run(job.applicationId);
      return Object.assign({}, job, { attempts: job.attempts + 1 });
    });
  }

  // Returns only the text and vacancy reference needed for assessment, never the candidate identity or original file name.
  function FindAssessmentInput(applicationId) {
    const row = statements.assessmentInput.get(applicationId);
    return row ? Object.assign({}, row) : null;
  }

  // Saves the anonymous profile, evidence and deterministic scores together before completing the queue job. meta
  // ({ model, promptVersion, thinkingLevel }) records how the assessment was produced; missing parts are stored as ''.
  function SaveAssessment(job, profile, judgements, scores, meta) {
    const how = meta || {};
    return RunInTransaction(db, () => {
      const changed = statements.markAssessed.run(job.applicationId);
      if (Number(changed.changes) === 0) throw new Error('The CV has expired or is no longer available for assessment.');
      statements.saveProfile.run(job.applicationId, JSON.stringify(profile), JSON.stringify(judgements), scores.mustHaveCoverage, scores.overallScore,
        String(how.model || ''), String(how.promptVersion || ''), String(how.thinkingLevel || ''));
      statements.completeJob.run(job.id);
      return { ok: true };
    });
  }

  // Stops assessment without a score when redaction or readable evidence is not safe enough for AI processing.
  function SetManualReview(job, message) {
    return RunInTransaction(db, () => {
      statements.manualReview.run(String(message || 'Manual review is required.').slice(0, 300), job.applicationId);
      statements.completeJob.run(job.id);
      return { ok: true };
    });
  }

  // Keeps temporary provider failures retryable using the existing queue backoff policy.
  function RetryAssessment(job, message, options = {}) {
    return RunInTransaction(db, () => {
      statements.retryJob.run(options.preserveAttempt ? 1 : 0, String(message || 'Temporary AI failure.').slice(0, 300), job.id);
      statements.resetPending.run(String(message || 'Temporary AI failure.').slice(0, 300), job.applicationId);
    });
  }

  // Records a final provider or configuration failure without creating an unsupported score.
  function FailAssessment(job, message) {
    return RunInTransaction(db, () => {
      statements.failJob.run(String(message || 'AI assessment failed.').slice(0, 300), job.id);
      statements.markFailed.run(String(message || 'AI assessment failed.').slice(0, 300), job.applicationId);
    });
  }

  return {
    CreateApplication,
    ClaimNextAssessment,
    // Exposes aggregate queue counts for console diagnostics without revealing candidate identities or CV data.
    GetAssessmentQueueStats() {
      const jobs = statements.assessmentQueueStats.get();
      const applications = statements.applicationAssessmentStats.get();
      return {
        queued: Number(jobs.queued),
        running: Number(jobs.running),
        completed: Number(jobs.completed),
        failed: Number(jobs.failed),
        retryableFailed: Number(jobs.retryableFailed),
        blockedFailed: Number(jobs.blockedFailed),
        pendingApplications: Number(applications.pendingApplications),
        runningApplications: Number(applications.runningApplications),
        assessedApplications: Number(applications.assessedApplications),
        manualReviewApplications: Number(applications.manualReviewApplications),
      };
    },
    // Safely retry eligible failures from the HR screening page. A retry is allowed only while the original
    // redacted source text is still retained; expired or empty CV records stay failed for manual resolution.
    RetryFailedAssessments() {
      return RunInTransaction(db, () => {
        const jobs = statements.retryableFailedAssessments.all();
        let requeued = 0;
        jobs.forEach((job) => {
          const applicationChanged = Number(statements.resetFailedAssessment.run(job.applicationId).changes);
          if (applicationChanged === 0) return;
          const jobChanged = Number(statements.requeueFailedAssessment.run(job.jobId).changes);
          if (jobChanged !== 1) throw new Error('A failed assessment changed while it was being requeued.');
          requeued += 1;
        });
        return { ok: true, requeued };
      });
    },
    FindAssessmentInput,
    SaveAssessment,
    SetManualReview,
    RetryAssessment,
    FailAssessment,
    // Lists the candidate's own status cards without returning private CV or assessment fields.
    ListForCandidate(candidateId) { return statements.listForCandidate.all(candidateId).map((row) => Object.assign({}, row)); },
    // Checks for a duplicate before doing expensive extraction work.
    HasApplication(candidateId, requestId) { return Boolean(statements.findForCandidate.get(candidateId, requestId)); },
    // Returns anonymised profiles and evidence only; the application identity is not joined into this result.
    ListAssessmentsForVacancy(requestId) {
      return statements.listAssessments.all(requestId).map((row) => ({
        applicationId: row.applicationId,
        status: row.status,
        rejectionReason: row.rejectionReason,
        isRejectionHeld: Boolean(row.rejectionHeldAt),
        profile: JSON.parse(row.profileJson),
        judgements: JSON.parse(row.judgementsJson),
        mustHaveCoverage: row.mustHaveCoverage,
        overallScore: row.overallScore,
        scoredByPerson: Boolean(row.scoredByPerson),
        assessedAt: row.assessedAt,
        aiModel: row.aiModel,
        promptVersion: row.promptVersion,
        thinkingLevel: row.thinkingLevel,
      }));
    },
    // Returns only the ids of applications that need a person to read the CV, because no safe score exists for them.
    ListManualReviewForVacancy(requestId) {
      return statements.listManualReview.all(requestId).map((row) => ({ applicationId: row.applicationId, reason: row.reason || '' }));
    },
    // Counts the applications that are not scored yet (waiting, running or failed) without returning anything about them.
    CountUnassessedForVacancy(requestId) {
      return Number(statements.countUnassessed.get(requestId).total);
    },
    // Finds only applications whose vacancy has been closed for at least twelve months.
    ListExpiredCvArtifacts() { return statements.listExpired.all().map((row) => Object.assign({}, row)); },
    // Clears the CV file, its original name, extracted text and anonymous profile but keep the application identity record.
    DeleteCvArtifacts(applicationId) {
      return RunInTransaction(db, () => {
        statements.deleteProfile.run(applicationId);
        db.prepare('DELETE FROM application_manual_judgements WHERE application_id = ?').run(applicationId);
        db.prepare('DELETE FROM application_manual_reviews WHERE application_id = ?').run(applicationId);
        statements.clearCv.run(applicationId);
        statements.expireJobs.run(applicationId);
        statements.expireExtraction.run(applicationId);
        return { ok: true };
      });
    },
    // Returns only what screening needs to decide whether an application may be shortlisted: which vacancy it
    // belongs to, its stage and whether it was assessed. The candidate is never joined here.
    FindApplicationForScreening(applicationId) {
      const row = statements.findForScreening.get(applicationId);
      return row ? Object.assign({}, row) : null;
    },
    // Moves an assessed application from RECEIVED to SHORTLISTED and record who did it and when. The stage is
    // checked inside the UPDATE, so two clicks at once cannot both succeed. Returns true only if this call changed it.
    // Parks the application for the hiring manager and remember the stage it came from.
    MarkRejectionRecommended(applicationId, actorId, reason) {
      const result = db.prepare('UPDATE vacancy_applications SET rejection_previous_status = status, status = ?,' +
        ' rejection_recommended_by = ?, rejection_reason = ?, rejection_recommended_at = CURRENT_TIMESTAMP,' +
        ' rejection_decided_by = NULL, rejection_decided_at = NULL, rejection_decision_note = NULL, rejection_held_at = NULL' +
        " WHERE id = ? AND status IN (?, ?) AND (assessment_status = 'ASSESSED' OR " + ScoredByPerson('vacancy_applications.id') + ')')
        .run(ApplicationStatuses.REJECTION_RECOMMENDED, actorId, reason, applicationId,
          ApplicationStatuses.RECEIVED, ApplicationStatuses.SHORTLISTED);
      return Number(result.changes) === 1;
    },

    // Undoes a recommendation that nobody has decided yet.
    WithdrawRejectionRecommendation(applicationId) {
      const result = db.prepare('UPDATE vacancy_applications SET status = rejection_previous_status, rejection_reason = NULL' +
        ' WHERE id = ? AND status = ? AND rejection_held_at IS NULL').run(applicationId, ApplicationStatuses.REJECTION_RECOMMENDED);
      return Number(result.changes) === 1;
    },

    // Finds what is needed to check who may decide on an application.
    FindRejectionContext(applicationId) {
      return db.prepare('SELECT a.status AS status, a.request_id AS vacancyId, h.hiring_manager_id AS hiringManagerId' +
        ' FROM vacancy_applications a JOIN hiring_requests h ON h.id = a.request_id WHERE a.id = ?').get(applicationId) || null;
    },

    // Lists the vacancies where this person has recommendations waiting.
    ListVacancyIdsAwaitingDecision(userId) {
      return db.prepare('SELECT DISTINCT a.request_id AS vacancyId FROM vacancy_applications a' +
        ' JOIN hiring_requests h ON h.id = a.request_id WHERE a.status = ? AND h.hiring_manager_id = ?')
        .all(ApplicationStatuses.REJECTION_RECOMMENDED, userId).map((row) => row.vacancyId);
    },

    // Decides a whole batch in one transaction, so it is saved completely or not at all. A confirmed rejection calls
    // onRejected(applicationId) inside that transaction, so the stage and the candidate's message are saved together.
    // A held one keeps its stage and is only marked, and can later be released (confirm) or reverted (override).
    DecideRejections(applicationIds, actorId, { isConfirmed, isHold, note, onRejected, onConfirmed }) {
      let change = 'status = rejection_previous_status, rejection_held_at = NULL';
      if (isConfirmed) change = isHold ? "rejection_held_at = datetime('now')" : "status = '" + ApplicationStatuses.NOT_SELECTED + "', rejection_held_at = NULL";
      const update = db.prepare('UPDATE vacancy_applications SET ' + change + ', rejection_decided_by = ?,' +
        ' rejection_decided_at = CURRENT_TIMESTAMP, rejection_decision_note = ? WHERE id = ? AND status = ?' +
        (isHold ? ' AND rejection_held_at IS NULL' : ''));
      return RunInTransaction(db, () => {
        for (const applicationId of applicationIds) {
          if (Number(update.run(actorId, note, applicationId, ApplicationStatuses.REJECTION_RECOMMENDED).changes) !== 1) return { ok: false };
          if (isConfirmed && onConfirmed) onConfirmed(applicationId);
          if (isConfirmed && !isHold && onRejected) onRejected(applicationId);
        }
        return { ok: true };
      });
    },

    MarkShortlisted(applicationId, actorId) {
      const result = statements.markShortlisted.run(ApplicationStatuses.SHORTLISTED, actorId, applicationId, ApplicationStatuses.RECEIVED);
      return Number(result.changes) === 1;
    },
    // Returns the candidate's name and email. Only the reveal path may call this, after it has written the audit row.
    FindCvText(applicationId) {
      const row = db.prepare('SELECT cv_text AS cvText FROM vacancy_applications WHERE id = ?').get(applicationId);
      return row && row.cvText ? row.cvText : '';
    },

    // Looks up up the name and email behind an application.
    FindCandidateContact(applicationId) {
      const row = statements.findContact.get(applicationId);
      return row ? { name: row.name, email: row.email || '' } : null;
    },
    // Leaves an audit record whenever a later authorised workflow reveals an application's identity.
    RecordIdentityAccess(applicationId, actorId, reason) {
      const cleanReason = String(reason || '').trim().slice(0, 300);
      if (!cleanReason) throw new Error('An identity access reason is required.');
      statements.auditIdentity.run(applicationId, actorId, cleanReason);
    },
  };
}

module.exports = { CreateApplicationStore };
