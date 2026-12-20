'use strict';

const { EnsureJobScheduleTable, NotDeferredCondition } = require('./JobSchedule');

const { RunInTransaction } = require('./Transactions');
const { ToSqlList, AddColumnIfMissing } = require('./SchemaHelpers');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { OutcomeKinds, OutcomeStatuses, OutcomeLimits, ClosureOutcomeLabels } = require('../config/OutcomeMessageRules');
const { RequestStatuses } = require('../config/RequestWorkflow');

function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

function OutcomeTableDefinition(tableName) {
  return 'CREATE TABLE IF NOT EXISTS ' + tableName + ' (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL UNIQUE REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' outcome TEXT NOT NULL CHECK (outcome IN (' + ToSqlList(Object.values(OutcomeKinds)) + ')),' +
    ' status TEXT NOT NULL CHECK (status IN (' + ToSqlList(Object.values(OutcomeStatuses)) + ')),' +
    ' attempts INTEGER NOT NULL DEFAULT 0,' +
    ' error_message TEXT,' +
    ' subject TEXT,' +
    ' body TEXT,' +
    ' sent_by INTEGER REFERENCES users(id),' +
    ' requested_by INTEGER REFERENCES users(id),' +
    ' sent_at TEXT,' +
    " created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))," +
    " updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))" +
    ');';
}

const OutcomeQueueIndex = 'CREATE INDEX IF NOT EXISTS idx_outcome_messages_queue ON outcome_messages(status, id);';

function UpgradeOutcomeKindRule(db) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'outcome_messages'").get();
  if (!table || Object.values(OutcomeKinds).every((kind) => table.sql.includes("'" + kind + "'"))) return;
  RunInTransaction(db, () => {
    db.exec('DROP TABLE IF EXISTS outcome_messages_upgrade;');
    db.exec(OutcomeTableDefinition('outcome_messages_upgrade'));
    db.exec('INSERT INTO outcome_messages_upgrade (' + OutcomeColumnsToCopy + ') SELECT ' + OutcomeColumnsToCopy + ' FROM outcome_messages;');
    db.exec('DROP TABLE outcome_messages;');
    db.exec('ALTER TABLE outcome_messages_upgrade RENAME TO outcome_messages;');
    db.exec(OutcomeQueueIndex);
    return { ok: true };
  });
}

const OutcomeColumnsToCopy = 'id, application_id, outcome, status, attempts, error_message, subject, body, sent_by, requested_by, sent_at, created_at, updated_at';

const StagesStillInProcess = Object.freeze([ApplicationStatuses.RECEIVED, ApplicationStatuses.SHORTLISTED, ApplicationStatuses.REJECTION_RECOMMENDED]);

function CreateOutcomeMessageStore(db) {
  db.exec(OutcomeTableDefinition('outcome_messages') + OutcomeQueueIndex);
  AddColumnIfMissing(db, 'outcome_messages', 'requested_by', 'INTEGER REFERENCES users(id)');
  UpgradeOutcomeKindRule(db);

  const Now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  EnsureJobScheduleTable(db);
  const statements = {
    enqueue: db.prepare("INSERT INTO outcome_messages (application_id, outcome, status, requested_by) VALUES (?, ?, 'QUEUED', ?) ON CONFLICT(application_id) DO NOTHING"),
    recoverRunning: db.prepare("UPDATE outcome_messages SET status = 'QUEUED', updated_at = " + Now + " WHERE status = 'RUNNING'"),
    nextDraft: db.prepare(
      'SELECT o.id AS id, o.application_id AS applicationId, o.outcome AS outcome, o.requested_by AS requestedBy, o.attempts AS attempts, r.job_title AS jobTitle' +
      ' FROM outcome_messages o JOIN vacancy_applications a ON a.id = o.application_id JOIN hiring_requests r ON r.id = a.request_id' +
      " WHERE o.status = 'QUEUED' AND " + NotDeferredCondition('OUTCOME', 'o.id') + " ORDER BY o.id LIMIT 1"
    ),
    claimDraft: db.prepare("UPDATE outcome_messages SET status = 'RUNNING', attempts = attempts + 1, updated_at = " + Now + " WHERE id = ? AND status = 'QUEUED'"),
    saveDraft: db.prepare("UPDATE outcome_messages SET status = 'DRAFT', subject = ?, body = ?, error_message = NULL, updated_at = " + Now + " WHERE id = ? AND status = 'RUNNING'"),
    retryDraft: db.prepare("UPDATE outcome_messages SET status = 'QUEUED', attempts = CASE WHEN ? = 1 THEN MAX(0, attempts - 1) ELSE attempts END, error_message = ?, updated_at = " + Now + " WHERE id = ? AND status = 'RUNNING'"),
    failDraft: db.prepare("UPDATE outcome_messages SET status = 'FAILED', error_message = ?, updated_at = " + Now + " WHERE id = ? AND status = 'RUNNING'"),
    requeueFailed: db.prepare("UPDATE outcome_messages SET status = 'QUEUED', attempts = 0, error_message = NULL, requested_by = ?, updated_at = " + Now + " WHERE id = ? AND status = 'FAILED'"),
    listUnsent: db.prepare(
      'SELECT o.id AS id, o.application_id AS applicationId, o.outcome AS outcome, o.status AS status, o.subject AS subject,' +
      ' o.body AS body, o.error_message AS errorMessage, r.job_title AS jobTitle, o.created_at AS createdAt' +
      " FROM outcome_messages o JOIN vacancy_applications a ON a.id = o.application_id JOIN hiring_requests r ON r.id = a.request_id" +
      " WHERE o.status != 'SENT' ORDER BY o.id LIMIT ?"
    ),
    findForSend: db.prepare(
      'SELECT o.id AS id, o.application_id AS applicationId, o.outcome AS outcome, a.request_id AS requestId, (SELECT r.positions FROM hiring_requests r WHERE r.id = a.request_id) AS positions, o.status AS status, a.status AS applicationStatus,' +
      ' a.candidate_id AS candidateId, COALESCE(a.submitted_name, u.display_name) AS candidateName' +
      ' FROM outcome_messages o JOIN vacancy_applications a ON a.id = o.application_id LEFT JOIN users u ON u.id = a.candidate_id WHERE o.id = ?'
    ),
    findByApplication: db.prepare('SELECT id, status FROM outcome_messages WHERE application_id = ?'),
    markSent: db.prepare("UPDATE outcome_messages SET status = 'SENT', subject = ?, body = ?, sent_by = ?, sent_at = " + Now + ", updated_at = " + Now + " WHERE id = ? AND status = 'DRAFT'"),
    insertSent: db.prepare(
      'INSERT INTO outcome_messages (application_id, outcome, status, subject, body, sent_by, sent_at)' +
      " VALUES (?, ?, 'SENT', ?, ?, ?, " + Now + ') ON CONFLICT(application_id) DO NOTHING'
    ),
    findRecipient: db.prepare(
      'SELECT a.candidate_id AS candidateId, a.rejection_decided_by AS decidedBy, r.job_title AS jobTitle,' +
      ' COALESCE(a.submitted_name, u.display_name) AS candidateName FROM vacancy_applications a' +
      ' JOIN hiring_requests r ON r.id = a.request_id LEFT JOIN users u ON u.id = a.candidate_id WHERE a.id = ?'
    ),
    listHeldRejections: db.prepare(
      'SELECT a.id AS applicationId FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id' +
      ' WHERE a.status = ? AND a.rejection_held_at IS NOT NULL AND r.status IN (?, ?) AND (? IS NULL OR r.id = ?) ORDER BY a.id'
    ),
    endHeldRejection: db.prepare('UPDATE vacancy_applications SET status = ?, rejection_held_at = NULL WHERE id = ?'),
    releaseDecision: db.prepare('UPDATE hiring_decisions SET outcome_released_at = ' + Now + ' WHERE application_id = ? AND outcome_released_at IS NULL AND undone_at IS NULL'),
    deleteUnsent: db.prepare("DELETE FROM outcome_messages WHERE application_id = ? AND status != 'SENT'"),
    listHeld: db.prepare(
      'SELECT a.id AS applicationId FROM vacancy_applications a WHERE a.candidate_id = ? AND (' +
      " EXISTS (SELECT 1 FROM outcome_messages o WHERE o.application_id = a.id AND o.status != 'SENT')" +
      ' OR EXISTS (SELECT 1 FROM hiring_decisions d WHERE d.application_id = a.id AND d.outcome_released_at IS NULL AND d.undone_at IS NULL))'
    ),
    queueClosureMessages: db.prepare(
      "INSERT INTO outcome_messages (application_id, outcome, status) SELECT a.id, ?, 'QUEUED' FROM vacancy_applications a" +
      ' WHERE a.request_id = ? AND a.status IN (' + ToSqlList(StagesStillInProcess) + ') AND a.rejection_held_at IS NULL ON CONFLICT(application_id) DO NOTHING'
    ),
    moveClosureApplications: db.prepare('UPDATE vacancy_applications SET status = ? WHERE request_id = ? AND status IN (' + ToSqlList(StagesStillInProcess) + ') AND rejection_held_at IS NULL'),
    listClosedWithPeople: db.prepare(
      'SELECT DISTINCT r.id AS requestId, r.status AS requestStatus FROM hiring_requests r JOIN vacancy_applications a ON a.request_id = r.id' +
      ' WHERE r.status IN (?, ?) AND a.status IN (' + ToSqlList(StagesStillInProcess) + ')'
    ),
    listReleasedClosure: db.prepare(
      'SELECT o.application_id AS applicationId, o.outcome AS outcome FROM outcome_messages o JOIN vacancy_applications a ON a.id = o.application_id' +
      " WHERE a.candidate_id = ? AND o.status = 'SENT' AND o.outcome IN (" + ToSqlList(Object.keys(ClosureOutcomeLabels)) + ')'
    ),
    backfillDecisions: db.prepare(
      'INSERT INTO outcome_messages (application_id, outcome, status) SELECT d.application_id, d.decision, \'QUEUED\' FROM hiring_decisions d' +
      ' WHERE d.outcome_released_at IS NULL AND d.undone_at IS NULL AND NOT EXISTS (SELECT 1 FROM outcome_messages o WHERE o.application_id = d.application_id)'
    ),
    backfillRejections: db.prepare(
      "INSERT INTO outcome_messages (application_id, outcome, status) SELECT a.id, 'REJECTED', 'QUEUED' FROM vacancy_applications a" +
      ' WHERE a.status = ? AND NOT EXISTS (SELECT 1 FROM hiring_decisions d WHERE d.application_id = a.id)' +
      ' AND NOT EXISTS (SELECT 1 FROM outcome_messages o WHERE o.application_id = a.id)'
    ),
  };

  statements.recoverRunning.run();
  statements.backfillDecisions.run();
  statements.backfillRejections.run(ApplicationStatuses.NOT_SELECTED);

  function QueueClosureMessages(requestId, outcomeKind) {
    const queued = Number(statements.queueClosureMessages.run(outcomeKind, requestId).changes);
    statements.moveClosureApplications.run(ApplicationStatuses.NOT_SELECTED, requestId);
    return queued;
  }

  RunInTransaction(db, () => {
    statements.listClosedWithPeople.all(RequestStatuses.FILLED, RequestStatuses.WITHDRAWN).forEach((row) => {
      const kind = row.requestStatus === RequestStatuses.FILLED ? OutcomeKinds.NOT_SELECTED_FILLED : OutcomeKinds.VACANCY_WITHDRAWN;
      QueueClosureMessages(row.requestId, kind);
    });
    return { ok: true };
  });

  return {
    EnqueueDraft(applicationId, outcome, requestedBy = null) {
      statements.enqueue.run(applicationId, outcome, requestedBy);
      const queued = statements.findByApplication.get(applicationId);
      return queued && ['QUEUED', 'RUNNING'].includes(queued.status) ? queued.id : null;
    },

    ClaimNextDraft() {
      const job = statements.nextDraft.get();
      if (!job) return undefined;
      if (Number(statements.claimDraft.run(job.id).changes) === 0) return undefined;
      return Object.assign({}, job, { attempts: job.attempts + 1 });
    },

    SaveDraft(id, subject, body) {
      return Number(statements.saveDraft.run(subject, body, id).changes) === 1;
    },

    RetryDraft(id, message, options = {}) {
      statements.retryDraft.run(options.preserveAttempt ? 1 : 0, message, id);
    },

    FailDraft(id, message) {
      statements.failDraft.run(message, id);
    },

    RequeueFailedDraft(id, requestedBy = null) {
      return Number(statements.requeueFailed.run(requestedBy, id).changes) === 1;
    },

    ListUnsentMessages() {
      return statements.listUnsent.all(OutcomeLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    FindForSend(id) {
      return ConvertRowToObject(statements.findForSend.get(id));
    },

    MarkSent(id, sentBy, subject, body) {
      return Number(statements.markSent.run(subject, body, sentBy, id).changes) === 1;
    },

    ReleaseDecision(applicationId) {
      statements.releaseDecision.run(applicationId);
    },

    FindRejectionRecipient(applicationId) {
      return ConvertRowToObject(statements.findRecipient.get(applicationId));
    },

    RecordSentMessage(applicationId, outcome, subject, body, sentBy) {
      return Number(statements.insertSent.run(applicationId, outcome, subject, body, sentBy).changes) === 1;
    },

    ListHeldRejections(requestId = null) {
      return statements.listHeldRejections.all(ApplicationStatuses.REJECTION_RECOMMENDED, RequestStatuses.FILLED,
        RequestStatuses.WITHDRAWN, requestId, requestId).map((row) => row.applicationId);
    },

    EndHeldRejection(applicationId) {
      statements.endHeldRejection.run(ApplicationStatuses.NOT_SELECTED, applicationId);
    },

    QueueClosureMessages,

    ListReleasedClosureOutcomes(candidateId) {
      return statements.listReleasedClosure.all(candidateId).map(ConvertRowToObject);
    },

    DeleteUnsentForApplication(applicationId) {
      statements.deleteUnsent.run(applicationId);
    },

    ListHeldOutcomeApplicationIds(candidateId) {
      return statements.listHeld.all(candidateId).map((row) => row.applicationId);
    },

    RunAsOneUnit(work) {
      return RunInTransaction(db, work);
    },
  };
}

module.exports = { CreateOutcomeMessageStore };
