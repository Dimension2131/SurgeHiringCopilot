'use strict';

// I keep the SQL for the hiring manager's final decision here. One row records one decision for one application:
// who made it, when, an optional note, and the weighted totals the hiring manager saw. Every value goes in as a
// bound parameter.
const { RunInTransaction } = require('./Transactions');
const { BookingStatuses } = require('../config/InterviewBookingRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses } = require('../config/RequestWorkflow');
const { FinalDecisions, DecisionLimits } = require('../config/HiringDecisionRules');
const { ToSqlList, AddColumnIfMissing } = require('./SchemaHelpers');

// I copy a database row into an ordinary object.
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// I create the table on first run and return the operations on it.
function CreateHiringDecisionStore(db) {
  // outcome_released_at stays empty until Phase 13b sends the outcome; until then the candidate reads "Under review".
  db.exec(
    'CREATE TABLE IF NOT EXISTS hiring_decisions (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL UNIQUE REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' decision TEXT NOT NULL CHECK (decision IN (' + ToSqlList(Object.values(FinalDecisions)) + ')),' +
    ' decided_by INTEGER NOT NULL REFERENCES users(id),' +
    " decided_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))," +
    ' note TEXT,' +
    ' scores_snapshot TEXT NOT NULL,' +
    ' outcome_released_at TEXT' +
    ');'
  );

  // A decision can be withdrawn before it is sent (the hiring manager's undo). The row stays, with who undid it and when,
  // and a new decision replaces it. I add the two columns to a table made by Phase 13a.
  AddColumnIfMissing(db, 'hiring_decisions', 'undone_by', 'INTEGER REFERENCES users(id)');
  AddColumnIfMissing(db, 'hiring_decisions', 'undone_at', 'TEXT');

  const statements = {
    findContext: db.prepare(
      'SELECT a.id AS applicationId, a.status AS applicationStatus, r.id AS requestId, r.status AS requestStatus,' +
      ' r.seniority AS seniority, r.template_id AS templateId, r.job_title AS jobTitle, r.positions AS positions, r.hiring_manager_id AS hiringManagerId,' +
      ' m.is_active AS hiringManagerIsActive' +
      ' FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id' +
      ' LEFT JOIN users m ON m.id = r.hiring_manager_id WHERE a.id = ?'
    ),
    listWaiting: db.prepare(
      'SELECT a.id AS applicationId, r.job_title AS jobTitle FROM vacancy_applications a' +
      ' JOIN hiring_requests r ON r.id = a.request_id WHERE r.hiring_manager_id = ? AND a.status = ? AND r.status = ?' +
      ' AND EXISTS (SELECT 1 FROM interview_bookings b WHERE b.application_id = a.id AND b.status = ?)' +
      ' ORDER BY a.id LIMIT ?'
    ),
    listAcceptedBookings: db.prepare(
      'SELECT b.id AS bookingId, b.phase_position AS phasePosition, b.interview_date AS interviewDate,' +
      ' b.panel_size AS panelSize, u.display_name AS interviewerName, p.name AS phaseName, p.interviewer_kind AS interviewerKind' +
      ' FROM interview_bookings b JOIN vacancy_applications a ON a.id = b.application_id' +
      ' JOIN hiring_requests r ON r.id = a.request_id JOIN users u ON u.id = b.interviewer_id' +
      ' LEFT JOIN interview_template_phases p ON p.template_id = r.template_id AND p.position = b.phase_position' +
      ' WHERE b.application_id = ? AND b.status = ? ORDER BY b.phase_position, b.id'
    ),
    findDecision: db.prepare(
      'SELECT decision, decided_by AS decidedBy, decided_at AS decidedAt, note, outcome_released_at AS outcomeReleasedAt,' +
      ' undone_by AS undoneBy, undone_at AS undoneAt FROM hiring_decisions WHERE application_id = ?'
    ),
    // A new decision either creates the row or replaces one that was withdrawn. It never replaces a live decision.
    insertDecision: db.prepare(
      'INSERT INTO hiring_decisions (application_id, decision, decided_by, note, scores_snapshot) VALUES (?, ?, ?, ?, ?)' +
      ' ON CONFLICT(application_id) DO UPDATE SET decision = excluded.decision, decided_by = excluded.decided_by,' +
      " decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), note = excluded.note, scores_snapshot = excluded.scores_snapshot," +
      ' outcome_released_at = NULL, undone_by = NULL, undone_at = NULL WHERE hiring_decisions.undone_at IS NOT NULL'
    ),
    withdrawDecision: db.prepare(
      "UPDATE hiring_decisions SET undone_by = ?, undone_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')" +
      ' WHERE application_id = ? AND undone_at IS NULL AND outcome_released_at IS NULL'
    ),
    listDecidedUnsent: db.prepare(
      'SELECT a.id AS applicationId, r.job_title AS jobTitle, d.decision AS decision FROM hiring_decisions d' +
      ' JOIN vacancy_applications a ON a.id = d.application_id JOIN hiring_requests r ON r.id = a.request_id' +
      ' WHERE r.hiring_manager_id = ? AND d.undone_at IS NULL AND d.outcome_released_at IS NULL AND a.status IN (?, ?)' +
      ' ORDER BY a.id LIMIT ?'
    ),
    // A reserved position is an application that is HIRED now, whether or not HR has sent the message. A withdrawn
    // decision puts the application back to SHORTLISTED, so it stops counting by itself.
    countReservedHires: db.prepare('SELECT COUNT(*) AS total FROM vacancy_applications WHERE request_id = ? AND status = ?'),
    countReleasedHires: db.prepare(
      'SELECT COUNT(*) AS total FROM vacancy_applications a JOIN hiring_decisions d ON d.application_id = a.id' +
      ' WHERE a.request_id = ? AND a.status = ? AND d.decision = ? AND d.undone_at IS NULL AND d.outcome_released_at IS NOT NULL'
    ),
    moveStage: db.prepare('UPDATE vacancy_applications SET status = ? WHERE id = ? AND status = ?'),
    listHeld: db.prepare(
      'SELECT d.application_id AS applicationId FROM hiring_decisions d JOIN vacancy_applications a ON a.id = d.application_id' +
      ' WHERE a.candidate_id = ? AND d.outcome_released_at IS NULL AND d.undone_at IS NULL'
    ),
  };

  return {
    // I find an application with its stage, its vacancy's stage and the assigned hiring manager.
    FindDecisionContext(applicationId) {
      return ConvertRowToObject(statements.findContext.get(applicationId));
    },

    // I list the shortlisted applications on open vacancies that this person decides on and that have an accepted interview.
    ListApplicationsWaitingForDecision(hiringManagerId) {
      return statements.listWaiting.all(hiringManagerId, ApplicationStatuses.SHORTLISTED, RequestStatuses.VACANCY_OPEN,
        BookingStatuses.ACCEPTED, DecisionLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    // I list an application's accepted bookings with the phase and the interviewer's name, in phase order.
    ListAcceptedBookingsForApplication(applicationId) {
      return statements.listAcceptedBookings.all(applicationId, BookingStatuses.ACCEPTED).map(ConvertRowToObject);
    },

    // I find the decision recorded for an application, if there is one.
    FindDecision(applicationId) {
      return ConvertRowToObject(statements.findDecision.get(applicationId));
    },

    // I record the decision and move the stage. The stage is checked inside the UPDATE, so two clicks at once
    // cannot both win, and the unique application id stops a second record. I must be called inside RunAsOneUnit,
    // because a refusal here has to undo the insert too.
    SaveDecision(applicationId, decidedBy, decision, note, scoresSnapshot, newStage) {
      const inserted = statements.insertDecision.run(applicationId, decision, decidedBy, note, scoresSnapshot);
      if (Number(inserted.changes) !== 1) return { ok: false };
      const moved = statements.moveStage.run(newStage, applicationId, ApplicationStatuses.SHORTLISTED);
      return { ok: Number(moved.changes) === 1 };
    },

    // I withdraw a decision that has not been sent: I mark who undid it and put the application back to SHORTLISTED,
    // which unlocks interview scoring again. The stage is checked inside the UPDATE. I must be called inside RunAsOneUnit.
    WithdrawDecision(applicationId, undoneBy, stageToLeave) {
      if (Number(statements.withdrawDecision.run(undoneBy, applicationId).changes) !== 1) return { ok: false };
      const moved = statements.moveStage.run(ApplicationStatuses.SHORTLISTED, applicationId, stageToLeave);
      return { ok: Number(moved.changes) === 1 };
    },

    // I list this manager's decisions that are recorded but not yet sent to the candidate, so they can still be withdrawn.
    ListDecidedUnsent(hiringManagerId) {
      return statements.listDecidedUnsent.all(hiringManagerId, ApplicationStatuses.HIRED, ApplicationStatuses.NOT_SELECTED,
        DecisionLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    // I list this candidate's applications whose decision has not been sent yet, so their label stays neutral.
    ListHeldOutcomeApplicationIds(candidateId) {
      return statements.listHeld.all(candidateId).map((row) => row.applicationId);
    },

    // I count the positions a requisition has already reserved: every application that is HIRED, sent or not.
    CountReservedHires(requestId) {
      return Number(statements.countReservedHires.get(requestId, ApplicationStatuses.HIRED).total);
    },

    // I count the hires whose outcome message HR has already sent. The vacancy is full when this reaches its positions.
    CountReleasedHires(requestId) {
      return Number(statements.countReleasedHires.get(requestId, ApplicationStatuses.HIRED, FinalDecisions.HIRE).total);
    },

    // I run several steps as one unit, so a decision is checked and saved together or not at all.
    RunAsOneUnit(work) {
      return RunInTransaction(db, work);
    },
  };
}

module.exports = { CreateHiringDecisionStore };
