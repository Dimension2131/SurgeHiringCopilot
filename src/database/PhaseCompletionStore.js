'use strict';

// I keep the SQL for phase progress here. One row in interview_phase_completions says that someone marked a phase
// completed. In feedback-disabled Sprint 1 mode HR can also mark an accepted interviewer-run phase complete after its
// booked date has passed. I read template phases and live bookings so progress can be checked consistently.
const { ActiveBookingStatuses } = require('../config/InterviewBookingRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses } = require('../config/RequestWorkflow');
const { PhaseProgressLimits } = require('../config/PhaseProgressRules');
const { ToSqlList } = require('./SchemaHelpers');
const { RunInTransaction } = require('./Transactions');

// I copy a database row into an ordinary object.
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// I create the table on first run and return the operations on it.
function CreatePhaseCompletionStore(db) {
  // The phase is a template position, like a booking, so an old completion shows the phase now at its position.
  db.exec(
    'CREATE TABLE IF NOT EXISTS interview_phase_completions (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' phase_position INTEGER NOT NULL,' +
    ' completed_by INTEGER NOT NULL REFERENCES users(id),' +
    " completed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))," +
    ' UNIQUE (application_id, phase_position)' +
    ');'
  );

  const statements = {
    findContext: db.prepare(
      'SELECT a.id AS applicationId, a.status AS applicationStatus, r.id AS requestId, r.status AS requestStatus,' +
      ' r.template_id AS templateId, r.job_title AS jobTitle, r.hiring_manager_id AS hiringManagerId' +
      ' FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id WHERE a.id = ?'
    ),
    listPhases: db.prepare('SELECT position, name, interviewer_kind AS interviewerKind FROM interview_template_phases WHERE template_id = ? ORDER BY position'),
    listLiveBookings: db.prepare(
      'SELECT id AS bookingId, phase_position AS phasePosition, status, panel_size AS panelSize, interview_date AS interviewDate FROM interview_bookings WHERE application_id = ? AND status IN (' +
      ToSqlList(ActiveBookingStatuses) + ') ORDER BY phase_position, id'
    ),
    listCompletions: db.prepare('SELECT phase_position AS phasePosition, completed_by AS completedBy, completed_at AS completedAt FROM interview_phase_completions WHERE application_id = ?'),
    insertCompletion: db.prepare('INSERT OR IGNORE INTO interview_phase_completions (application_id, phase_position, completed_by) VALUES (?, ?, ?)'),
    // A person can only finish phases of shortlisted applications on open vacancies. The manager filter is optional,
    // so HR sees every one and a Project Lead sees only the requisitions that name them.
    listShortlisted: db.prepare(
      'SELECT a.id AS applicationId, r.job_title AS jobTitle FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id' +
      ' WHERE a.status = ? AND r.status = ? AND (? IS NULL OR r.hiring_manager_id = ?) ORDER BY a.id LIMIT ?'
    ),
  };

  return {
    // I find an application with its stage, its vacancy's stage, its template and its hiring manager.
    FindProgressContext(applicationId) {
      return ConvertRowToObject(statements.findContext.get(applicationId));
    },

    // I list the phases of a template in order.
    ListTemplatePhases(templateId) {
      return statements.listPhases.all(templateId).map(ConvertRowToObject);
    },

    // I list an application's live (pending or accepted) bookings, so I can tell "not booked" from "not accepted".
    ListLiveBookings(applicationId) {
      return statements.listLiveBookings.all(applicationId).map(ConvertRowToObject);
    },

    // I list the phases already marked completed for an application.
    ListCompletions(applicationId) {
      return statements.listCompletions.all(applicationId).map(ConvertRowToObject);
    },

    // I record that a phase was completed. A second mark changes nothing and says so, so two clicks cannot make two rows.
    InsertCompletion(applicationId, phasePosition, completedBy) {
      return Number(statements.insertCompletion.run(applicationId, phasePosition, completedBy).changes) === 1;
    },

    // I list shortlisted applications on open vacancies, for everyone (null) or for one hiring manager.
    ListShortlistedApplications(hiringManagerId) {
      const managerFilter = hiringManagerId === null || hiringManagerId === undefined ? null : hiringManagerId;
      return statements.listShortlisted.all(ApplicationStatuses.SHORTLISTED, RequestStatuses.VACANCY_OPEN, managerFilter, managerFilter,
        PhaseProgressLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    // I run several steps as one unit, so a check and a save happen together or not at all.
    RunAsOneUnit(work) {
      return RunInTransaction(db, work);
    },
  };
}

module.exports = { CreatePhaseCompletionStore };
