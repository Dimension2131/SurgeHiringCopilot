'use strict';

const { EnsureJobScheduleTable, NotDeferredCondition } = require('./JobSchedule');

// I keep the SQL for question packs here. One row belongs to one application: the gaps the code found (frozen when HR
// clicked), the questions, and who approved them and when. Every value goes in as a bound parameter.
const { ToSqlList } = require('./SchemaHelpers');
const { RunInTransaction } = require('./Transactions');
const { QuestionPackStatuses, QuestionPackLimits } = require('../config/QuestionPackRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses } = require('../config/RequestWorkflow');
const { BookingStatuses } = require('../config/InterviewBookingRules');

// I copy a database row into an ordinary object.
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// I read a stored JSON list, and give an empty list if it is damaged, so one bad row never breaks a page.
function ParseList(text) {
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

// I create the table on first run and return the operations on it. I must be created after the applications, the
// requisitions and the bookings, because I read their tables.
function CreateQuestionPackStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS question_packs (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL UNIQUE REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' status TEXT NOT NULL CHECK (status IN (' + ToSqlList(Object.values(QuestionPackStatuses)) + ')),' +
    ' attempts INTEGER NOT NULL DEFAULT 0,' +
    ' error_message TEXT,' +
    " gaps_json TEXT NOT NULL DEFAULT '[]'," +
    " questions_json TEXT NOT NULL DEFAULT '[]'," +
    ' requested_by INTEGER REFERENCES users(id),' +
    ' approved_by INTEGER REFERENCES users(id),' +
    ' approved_at TEXT,' +
    " created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))," +
    " updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))" +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_question_packs_queue ON question_packs(status, id);'
  );

  const Now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  EnsureJobScheduleTable(db);
  const statements = {
    findInput: db.prepare(
      'SELECT a.id AS applicationId, a.status AS applicationStatus, CASE WHEN EXISTS (SELECT 1 FROM application_manual_reviews m WHERE m.application_id = a.id AND m.status = \'COMPLETED\') THEN \'ASSESSED\' ELSE a.assessment_status END AS assessmentStatus, r.id AS requestId, r.status AS requestStatus,' +
      ' r.job_title AS jobTitle, r.seniority AS seniority, p.judgements_json AS judgementsJson' +
      ' FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id LEFT JOIN application_profiles p ON p.application_id = a.id WHERE a.id = ?'
    ),
    findPack: db.prepare('SELECT * FROM question_packs WHERE application_id = ?'),
    insertPack: db.prepare('INSERT INTO question_packs (application_id, status, gaps_json, requested_by) VALUES (?, ?, ?, ?)'),
    insertNoGaps: db.prepare("INSERT INTO question_packs (application_id, status, requested_by) VALUES (?, 'NO_GAPS', ?)"),
    resetPack: db.prepare(
      'UPDATE question_packs SET status = ?, gaps_json = ?, questions_json = ' + "'[]'" + ', attempts = 0, error_message = NULL, approved_by = NULL, approved_at = NULL,' +
      ' requested_by = ?, updated_at = ' + Now + ' WHERE application_id = ? AND status IN (\'DRAFTED\', \'NO_GAPS\', \'FAILED\')'
    ),
    recoverRunning: db.prepare("UPDATE question_packs SET status = 'QUEUED', updated_at = " + Now + " WHERE status = 'RUNNING'"),
    nextDraft: db.prepare(
      'SELECT q.id AS id, q.application_id AS applicationId, q.requested_by AS requestedBy, q.attempts AS attempts, q.gaps_json AS gapsJson, r.job_title AS jobTitle, r.seniority AS seniority' +
      ' FROM question_packs q JOIN vacancy_applications a ON a.id = q.application_id JOIN hiring_requests r ON r.id = a.request_id' +
      " WHERE q.status = 'QUEUED' AND " + NotDeferredCondition('QUESTION_PACK', 'q.id') + " ORDER BY q.id LIMIT 1"
    ),
    claimDraft: db.prepare("UPDATE question_packs SET status = 'RUNNING', attempts = attempts + 1, updated_at = " + Now + " WHERE id = ? AND status = 'QUEUED'"),
    saveDraft: db.prepare("UPDATE question_packs SET status = 'DRAFTED', questions_json = ?, error_message = NULL, updated_at = " + Now + " WHERE id = ? AND status = 'RUNNING'"),
    retryDraft: db.prepare("UPDATE question_packs SET status = 'QUEUED', attempts = CASE WHEN ? = 1 THEN MAX(0, attempts - 1) ELSE attempts END, error_message = ?, updated_at = " + Now + " WHERE id = ? AND status = 'RUNNING'"),
    failDraft: db.prepare("UPDATE question_packs SET status = 'FAILED', error_message = ?, updated_at = " + Now + " WHERE id = ? AND status = 'RUNNING'"),
    saveEdits: db.prepare(
      "UPDATE question_packs SET questions_json = ?, approved_by = NULL, approved_at = NULL, updated_at = " + Now + " WHERE application_id = ? AND status = 'DRAFTED'"
    ),
    approve: db.prepare("UPDATE question_packs SET approved_by = ?, approved_at = " + Now + ", updated_at = " + Now + " WHERE application_id = ? AND status = 'DRAFTED'"),
    deletePack: db.prepare('DELETE FROM question_packs WHERE application_id = ?'),
    // An interviewer may read a pack only when it is approved, the candidate is still shortlisted on an open vacancy,
    // and the person has a booking they accepted for that candidate in any phase.
    listReadable: db.prepare(
      'SELECT q.application_id AS applicationId, r.job_title AS jobTitle, q.questions_json AS questionsJson, q.approved_at AS approvedAt' +
      ' FROM question_packs q JOIN vacancy_applications a ON a.id = q.application_id JOIN hiring_requests r ON r.id = a.request_id' +
      " WHERE q.status = 'DRAFTED' AND q.approved_at IS NOT NULL AND a.status = ? AND r.status = ?" +
      ' AND EXISTS (SELECT 1 FROM interview_bookings b WHERE b.application_id = q.application_id AND b.interviewer_id = ? AND b.status = ?)' +
      ' ORDER BY q.application_id LIMIT ?'
    ),
  };

  // A draft that was being written when the process stopped goes back in the queue.
  statements.recoverRunning.run();

  // I turn a stored row into the shape the service uses.
  function DescribeRow(row) {
    if (!row) return undefined;
    return {
      id: row.id, applicationId: row.application_id, status: row.status, errorMessage: row.error_message,
      gaps: ParseList(row.gaps_json), questions: ParseList(row.questions_json),
      approvedBy: row.approved_by, approvedAt: row.approved_at, updatedAt: row.updated_at,
    };
  }

  return {
    // I find what a draft needs: the stage, the vacancy and the stored CV judgements. No candidate identity is joined.
    FindDraftingInput(applicationId) {
      const row = statements.findInput.get(applicationId);
      if (!row) return undefined;
      return Object.assign({}, row, { judgements: row.judgementsJson ? ParseList(row.judgementsJson) : [] });
    },

    // I find the pack of one application.
    FindPack(applicationId) {
      return DescribeRow(statements.findPack.get(applicationId));
    },

    // I start a pack, or restart one that is drafted, empty or failed, in one unit, so two clicks cannot both start it.
    // With no gaps it stores the answer without queueing. I say false when a draft is already running.
    StartPack(applicationId, gaps, requestedBy) {
      return RunInTransaction(db, () => {
        const status = gaps.length ? QuestionPackStatuses.QUEUED : QuestionPackStatuses.NO_GAPS;
        const existing = statements.findPack.get(applicationId);
        if (!existing) {
          statements.insertPack.run(applicationId, status, JSON.stringify(gaps), requestedBy);
          return true;
        }
        return Number(statements.resetPack.run(status, JSON.stringify(gaps), requestedBy, applicationId).changes) === 1;
      });
    },

    // I claim the oldest queued draft so two workers cannot take the same row.
    ClaimNextDraft() {
      const job = statements.nextDraft.get();
      if (!job) return undefined;
      if (Number(statements.claimDraft.run(job.id).changes) === 0) return undefined;
      return { id: job.id, applicationId: job.applicationId, requestedBy: job.requestedBy, attempts: job.attempts + 1, gaps: ParseList(job.gapsJson), jobTitle: job.jobTitle, seniority: job.seniority };
    },

    // I save the written questions. They only land if the row is still being worked on, so a deleted pack stays deleted.
    SaveDraft(id, questions) {
      return Number(statements.saveDraft.run(JSON.stringify(questions), id).changes) === 1;
    },

    // I put a temporary failure back in the queue for another attempt.
    RetryDraft(id, message, options = {}) {
      statements.retryDraft.run(options.preserveAttempt ? 1 : 0, message, id);
    },

    // I record a final failure so HR can try again.
    FailDraft(id, message) {
      statements.failDraft.run(message, id);
    },

    // I save HR's edited list and remove any approval, because the text is no longer the text that was approved.
    SaveEdits(applicationId, questions) {
      return Number(statements.saveEdits.run(JSON.stringify(questions), applicationId).changes) === 1;
    },

    // I approve a drafted pack.
    Approve(applicationId, approvedBy) {
      return Number(statements.approve.run(approvedBy, applicationId).changes) === 1;
    },

    // I delete a pack, whatever state it is in.
    DeletePack(applicationId) {
      return Number(statements.deletePack.run(applicationId).changes) === 1;
    },

    // I list the approved packs an interviewer may read, with the neutral application number only.
    ListReadableForInterviewer(interviewerId) {
      return statements.listReadable.all(ApplicationStatuses.SHORTLISTED, RequestStatuses.VACANCY_OPEN, interviewerId, BookingStatuses.ACCEPTED, QuestionPackLimits.LIST_MAX_ROWS)
        .map((row) => ({ applicationId: row.applicationId, jobTitle: row.jobTitle, questions: ParseList(row.questionsJson), approvedAt: row.approvedAt }));
    },

    // I run several steps as one unit.
    RunAsOneUnit(work) {
      return RunInTransaction(db, work);
    },
  };
}

module.exports = { CreateQuestionPackStore };
