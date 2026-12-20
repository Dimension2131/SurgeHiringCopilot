'use strict';

const { EnsureJobScheduleTable, NotDeferredCondition } = require('./JobSchedule');

const { ToSqlList, CheckTableIsCurrent } = require('./SchemaHelpers');
const { RunInTransaction } = require('./Transactions');
const { SummaryStatuses } = require('../config/SummaryRules');
const { ActiveBookingStatuses } = require('../config/InterviewBookingRules');

function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

function CreateInterviewSummaryStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS interview_summaries (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' phase_position INTEGER NOT NULL,' +
    ' status TEXT NOT NULL CHECK (status IN (' + ToSqlList(Object.values(SummaryStatuses)) + ')),' +
    ' summary_text TEXT,' +
    ' suggested_branch TEXT,' +
    ' reason TEXT,' +
    ' input_fingerprint TEXT NOT NULL,' +
    ' attempts INTEGER NOT NULL DEFAULT 0,' +
    ' error_message TEXT,' +
    ' requested_by INTEGER REFERENCES users(id),' +
    " created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))," +
    " updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))," +
    ' UNIQUE (application_id, phase_position)' +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_interview_summaries_queue ON interview_summaries(status, id);'
  );
  CheckTableIsCurrent(db, 'interview_summaries', 'input_fingerprint');

  const Now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  const columns = 'id, application_id AS applicationId, phase_position AS phasePosition, status, summary_text AS summaryText,' +
    ' suggested_branch AS suggestedBranch, reason, input_fingerprint AS inputFingerprint, attempts, error_message AS errorMessage,' +
    ' requested_by AS requestedBy, updated_at AS updatedAt';
  EnsureJobScheduleTable(db);
  const statements = {
    findContext: db.prepare(
      'SELECT a.id AS applicationId, a.status AS applicationStatus, r.id AS requestId, r.status AS requestStatus,' +
      ' r.template_id AS templateId, u.display_name AS candidateName' +
      ' FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id LEFT JOIN users u ON u.id = a.candidate_id WHERE a.id = ?'
    ),
    listPhases: db.prepare('SELECT position, name, interviewer_kind AS interviewerKind FROM interview_template_phases WHERE template_id = ? ORDER BY position'),
    listMembers: db.prepare(
      'SELECT b.id AS bookingId, u.display_name AS interviewerName FROM interview_bookings b JOIN users u ON u.id = b.interviewer_id' +
      ' WHERE b.application_id = ? AND b.phase_position = ? AND b.status IN (' + ToSqlList(ActiveBookingStatuses) + ') ORDER BY b.id'
    ),
    findSummary: db.prepare('SELECT ' + columns + ' FROM interview_summaries WHERE application_id = ? AND phase_position = ?'),
    listSummaries: db.prepare('SELECT ' + columns + ' FROM interview_summaries WHERE application_id = ? ORDER BY phase_position'),
    progressQueueState: db.prepare('SELECT id, status FROM interview_summaries WHERE id = ?'),
    insert: db.prepare('INSERT INTO interview_summaries (application_id, phase_position, status, input_fingerprint, requested_by) VALUES (?, ?, ?, ?, ?)'),
    reset: db.prepare(
      'UPDATE interview_summaries SET status = ?, input_fingerprint = ?, requested_by = ?, summary_text = NULL, suggested_branch = NULL,' +
      ' reason = NULL, attempts = 0, error_message = NULL, updated_at = ' + Now +
      " WHERE application_id = ? AND phase_position = ? AND status IN ('DRAFTED', 'FAILED')"
    ),
    recoverRunning: db.prepare("UPDATE interview_summaries SET status = 'QUEUED', updated_at = " + Now + " WHERE status = 'RUNNING'"),
    findNext: db.prepare('SELECT ' + columns + " FROM interview_summaries WHERE status = 'QUEUED' AND " + NotDeferredCondition('SUMMARY', 'interview_summaries.id') + " ORDER BY id LIMIT 1"),
    claim: db.prepare("UPDATE interview_summaries SET status = 'RUNNING', attempts = attempts + 1, updated_at = " + Now + " WHERE id = ? AND status = 'QUEUED'"),
    save: db.prepare(
      "UPDATE interview_summaries SET status = 'DRAFTED', summary_text = ?, suggested_branch = ?, reason = ?, input_fingerprint = ?," +
      ' error_message = NULL, updated_at = ' + Now + " WHERE id = ? AND status = 'RUNNING'"
    ),
    retry: db.prepare("UPDATE interview_summaries SET status = 'QUEUED', attempts = CASE WHEN ? = 1 THEN MAX(0, attempts - 1) ELSE attempts END, error_message = ?, updated_at = " + Now + " WHERE id = ? AND status = 'RUNNING'"),
    fail: db.prepare("UPDATE interview_summaries SET status = 'FAILED', error_message = ?, updated_at = " + Now + " WHERE id = ? AND status = 'RUNNING'"),
    deleteForApplication: db.prepare('DELETE FROM interview_summaries WHERE application_id = ?'),
  };

  statements.recoverRunning.run();

  return {
    FindSummaryContext(applicationId) {
      return ConvertRowToObject(statements.findContext.get(applicationId));
    },

    ListTemplatePhases(templateId) {
      return statements.listPhases.all(templateId).map(ConvertRowToObject);
    },

    ListPhaseMembers(applicationId, phasePosition) {
      return statements.listMembers.all(applicationId, phasePosition).map(ConvertRowToObject);
    },

    FindSummary(applicationId, phasePosition) {
      return ConvertRowToObject(statements.findSummary.get(applicationId, phasePosition));
    },

    GetProgressQueueState(id) {
      const row = statements.progressQueueState.get(id);
      return ConvertRowToObject(row);
    },

    ListSummaries(applicationId) {
      return statements.listSummaries.all(applicationId).map(ConvertRowToObject);
    },

    QueueDraft(applicationId, phasePosition, inputFingerprint, requestedBy) {
      return RunInTransaction(db, () => {
        if (!statements.findSummary.get(applicationId, phasePosition)) {
          statements.insert.run(applicationId, phasePosition, SummaryStatuses.QUEUED, inputFingerprint, requestedBy);
          return true;
        }
        return Number(statements.reset.run(SummaryStatuses.QUEUED, inputFingerprint, requestedBy, applicationId, phasePosition).changes) === 1;
      });
    },

    ClaimNextDraft() {
      const job = ConvertRowToObject(statements.findNext.get());
      if (!job || Number(statements.claim.run(job.id).changes) === 0) return undefined;
      return Object.assign(job, { status: SummaryStatuses.RUNNING, attempts: job.attempts + 1 });
    },

    SaveDraft(id, { summaryText, suggestedBranch, reason, inputFingerprint }) {
      return Number(statements.save.run(summaryText, suggestedBranch, reason, inputFingerprint, id).changes) === 1;
    },

    RetryDraft(id, message, options = {}) {
      statements.retry.run(options.preserveAttempt ? 1 : 0, message, id);
    },

    FailDraft(id, message) {
      statements.fail.run(message, id);
    },

    DeleteForApplication(applicationId) {
      return Number(statements.deleteForApplication.run(applicationId).changes);
    },
  };
}

module.exports = { CreateInterviewSummaryStore };
