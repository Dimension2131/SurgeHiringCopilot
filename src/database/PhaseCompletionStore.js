'use strict';

const { ActiveBookingStatuses } = require('../config/InterviewBookingRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses } = require('../config/RequestWorkflow');
const { PhaseProgressLimits } = require('../config/PhaseProgressRules');
const { ToSqlList } = require('./SchemaHelpers');
const { RunInTransaction } = require('./Transactions');

function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

function CreatePhaseCompletionStore(db) {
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
      'SELECT b.id AS bookingId, b.phase_position AS phasePosition, b.status, b.panel_size AS panelSize, b.interview_date AS interviewDate,' +
      ' b.start_time AS startTime, b.duration_minutes AS durationMinutes, u.display_name AS interviewerName FROM interview_bookings b LEFT JOIN users u ON u.id = b.interviewer_id' +
      ' WHERE b.application_id = ? AND b.status IN (' + ToSqlList(ActiveBookingStatuses) + ') ORDER BY b.phase_position, b.id'
    ),
    listCompletions: db.prepare('SELECT phase_position AS phasePosition, completed_by AS completedBy, completed_at AS completedAt FROM interview_phase_completions WHERE application_id = ?'),
    insertCompletion: db.prepare('INSERT OR IGNORE INTO interview_phase_completions (application_id, phase_position, completed_by) VALUES (?, ?, ?)'),
    listShortlisted: db.prepare(
      'SELECT a.id AS applicationId, r.job_title AS jobTitle FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id' +
      ' WHERE a.status = ? AND r.status = ? AND (? IS NULL OR r.hiring_manager_id = ?) ORDER BY a.id LIMIT ?'
    ),
  };

  return {
    FindProgressContext(applicationId) {
      return ConvertRowToObject(statements.findContext.get(applicationId));
    },

    ListTemplatePhases(templateId) {
      return statements.listPhases.all(templateId).map(ConvertRowToObject);
    },

    ListLiveBookings(applicationId) {
      return statements.listLiveBookings.all(applicationId).map(ConvertRowToObject);
    },

    ListCompletions(applicationId) {
      return statements.listCompletions.all(applicationId).map(ConvertRowToObject);
    },

    InsertCompletion(applicationId, phasePosition, completedBy) {
      return Number(statements.insertCompletion.run(applicationId, phasePosition, completedBy).changes) === 1;
    },

    ListShortlistedApplications(hiringManagerId) {
      const managerFilter = hiringManagerId === null || hiringManagerId === undefined ? null : hiringManagerId;
      return statements.listShortlisted.all(ApplicationStatuses.SHORTLISTED, RequestStatuses.VACANCY_OPEN, managerFilter, managerFilter,
        PhaseProgressLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    RunAsOneUnit(work) {
      return RunInTransaction(db, work);
    },
  };
}

module.exports = { CreatePhaseCompletionStore };
