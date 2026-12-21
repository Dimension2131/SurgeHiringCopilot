'use strict';

const { ToSqlList, AddColumnIfMissing } = require('./SchemaHelpers');
const { RunInTransaction } = require('./Transactions');
const { BookingStatuses, ActiveBookingStatuses, BookingLimits } = require('../config/InterviewBookingRules');
const { PanelSizeLimits } = require('../config/PanelRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');

function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

function CreateInterviewBookingStore(db) {
  const activeList = ToSqlList(ActiveBookingStatuses);
  db.exec(
    'CREATE TABLE IF NOT EXISTS interview_bookings (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' phase_position INTEGER NOT NULL,' +
    ' interviewer_id INTEGER NOT NULL REFERENCES users(id),' +
    ' interview_date TEXT NOT NULL,' +
    ' start_time TEXT NOT NULL,' +
    ' duration_minutes INTEGER NOT NULL,' +
    " status TEXT NOT NULL CHECK (status IN (" + ToSqlList(Object.values(BookingStatuses)) + "))," +
    ' booked_by INTEGER NOT NULL REFERENCES users(id),' +
    ' decline_reason TEXT,' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    ' responded_at TEXT,' +
    ' candidate_accepted_at TEXT,' +
    ' panel_size INTEGER NOT NULL DEFAULT 1' +
    ');' +
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_interview_bookings_one_per_member ON interview_bookings(application_id, phase_position, interviewer_id) WHERE status IN (' + activeList + ');' +
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_interview_bookings_one_per_slot ON interview_bookings(interviewer_id, interview_date, start_time) WHERE status IN (' + activeList + ');' +
    'CREATE INDEX IF NOT EXISTS idx_interview_bookings_interviewer ON interview_bookings(interviewer_id, interview_date);'
  );

  AddColumnIfMissing(db, 'interview_bookings', 'candidate_accepted_at', 'TEXT');
  AddColumnIfMissing(db, 'interview_bookings', 'panel_size', 'INTEGER NOT NULL DEFAULT 1');
  db.exec('DROP INDEX IF EXISTS idx_interview_bookings_one_per_phase');
  AddColumnIfMissing(db, 'hiring_requests', 'panel_sizes', "TEXT NOT NULL DEFAULT '{}'");

  const rowColumns = 'b.id AS bookingId, b.application_id AS applicationId, b.phase_position AS phasePosition,' +
    ' p.name AS phaseName, r.job_title AS jobTitle, b.interviewer_id AS interviewerId, u.display_name AS interviewerName,' +
    ' b.interview_date AS interviewDate, b.start_time AS startTime, b.duration_minutes AS durationMinutes,' +
    ' b.status AS status, b.decline_reason AS declineReason, b.panel_size AS panelSize,' +
    ' (SELECT COUNT(*) FROM interview_bookings l WHERE l.application_id = b.application_id AND l.phase_position = b.phase_position AND l.status IN (' + activeList + ')) AS liveCount';
  const rowJoins = ' FROM interview_bookings b' +
    ' JOIN vacancy_applications a ON a.id = b.application_id' +
    ' JOIN hiring_requests r ON r.id = a.request_id' +
    ' JOIN users u ON u.id = b.interviewer_id' +
    ' LEFT JOIN interview_template_phases p ON p.template_id = r.template_id AND p.position = b.phase_position';

  const statements = {
    findContext: db.prepare(
      'SELECT r.id AS requestId, a.status AS applicationStatus, r.status AS requestStatus, r.seniority AS seniority, r.job_role_id AS jobRoleId,' +
      ' r.target_start_date AS targetStartDate, r.template_id AS templateId, r.job_title AS jobTitle, r.panel_sizes AS panelSizes' +
      ' FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id WHERE a.id = ?'
    ),
    findPhase: db.prepare('SELECT position, name, interviewer_kind AS interviewerKind FROM interview_template_phases WHERE template_id = ? AND position = ?'),
    listActiveFrom: db.prepare(
      'SELECT interviewer_id AS interviewerId, interview_date AS interviewDate, start_time AS startTime, duration_minutes AS durationMinutes' +
      ' FROM interview_bookings WHERE status IN (' + activeList + ') AND interview_date >= ?'
    ),
    listActiveForApplication: db.prepare(
      'SELECT id, interviewer_id AS interviewerId, phase_position AS phasePosition, interview_date AS interviewDate, start_time AS startTime, duration_minutes AS durationMinutes' +
      ' FROM interview_bookings WHERE application_id = ? AND status IN (' + activeList + ')'
    ),
    listLiveForPhase: db.prepare(
      'SELECT id, interviewer_id AS interviewerId, phase_position AS phasePosition, interview_date AS interviewDate, start_time AS startTime,' +
      ' duration_minutes AS durationMinutes, status, panel_size AS panelSize FROM interview_bookings' +
      ' WHERE application_id = ? AND phase_position = ? AND status IN (' + activeList + ') ORDER BY id'
    ),
    setPanelSize: db.prepare('UPDATE interview_bookings SET panel_size = ? WHERE application_id = ? AND phase_position = ? AND status IN (' + activeList + ')'),
    cancelLiveForPhase: db.prepare('UPDATE interview_bookings SET status = ? WHERE application_id = ? AND phase_position = ? AND status IN (' + activeList + ')'),
    listDeclinedInterviewerIds: db.prepare('SELECT DISTINCT interviewer_id AS interviewerId FROM interview_bookings WHERE application_id = ? AND phase_position = ? AND status = ?'),
    insert: db.prepare(
      'INSERT INTO interview_bookings (application_id, phase_position, interviewer_id, interview_date, start_time, duration_minutes, status, booked_by, panel_size)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    findById: db.prepare('SELECT id, application_id AS applicationId, phase_position AS phasePosition, interviewer_id AS interviewerId, interview_date AS interviewDate, start_time AS startTime, status FROM interview_bookings WHERE id = ?'),
    respond: db.prepare(
      "UPDATE interview_bookings SET status = ?, decline_reason = ?, responded_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND interviewer_id = ? AND status = ?"
    ),
    findParties: db.prepare(
      'SELECT a.candidate_id AS candidateId, b.booked_by AS bookedBy, b.application_id AS applicationId, b.interview_date AS interviewDate,' +
      ' b.start_time AS startTime, b.duration_minutes AS durationMinutes, r.job_title AS jobTitle, p.name AS phaseName' +
      ' FROM interview_bookings b JOIN vacancy_applications a ON a.id = b.application_id JOIN hiring_requests r ON r.id = a.request_id' +
      ' LEFT JOIN interview_template_phases p ON p.template_id = r.template_id AND p.position = b.phase_position WHERE b.id = ?'
    ),
    listForCandidate: db.prepare(
      'SELECT b.id AS bookingId, r.job_title AS jobTitle, p.name AS phaseName, b.interview_date AS interviewDate, b.start_time AS startTime,' +
      ' b.duration_minutes AS durationMinutes' +
      ' FROM interview_bookings b JOIN vacancy_applications a ON a.id = b.application_id JOIN hiring_requests r ON r.id = a.request_id' +
      ' LEFT JOIN interview_template_phases p ON p.template_id = r.template_id AND p.position = b.phase_position' +
      ' WHERE a.candidate_id = ? AND b.status = ? AND (a.status NOT IN (?, ?) OR a.id IN (SELECT value FROM json_each(?))) AND b.interview_date >= ?' +
      ' AND b.id = (SELECT MIN(m.id) FROM interview_bookings m WHERE m.application_id = b.application_id AND m.phase_position = b.phase_position AND m.status IN (' + activeList + '))' +
      ' AND NOT EXISTS (SELECT 1 FROM interview_bookings m WHERE m.application_id = b.application_id AND m.phase_position = b.phase_position AND m.status = ?)' +
      ' AND (SELECT COUNT(*) FROM interview_bookings m WHERE m.application_id = b.application_id AND m.phase_position = b.phase_position AND m.status IN (' + activeList + ')) >= b.panel_size' +
      ' ORDER BY b.interview_date, b.start_time LIMIT ?'
    ),
    listActiveForRequest: db.prepare(
      'SELECT id, application_id AS applicationId, phase_position AS phasePosition, interviewer_id AS interviewerId, interview_date AS interviewDate,' +
      ' start_time AS startTime, status, panel_size AS panelSize FROM interview_bookings WHERE status IN (' + activeList + ') AND application_id IN' +
      ' (SELECT id FROM vacancy_applications WHERE request_id = ?) ORDER BY id'
    ),
    cancelForRequest: db.prepare(
      'UPDATE interview_bookings SET status = ? WHERE status IN (' + activeList + ') AND application_id IN' +
      ' (SELECT id FROM vacancy_applications WHERE request_id = ?)'
    ),
    cancel: db.prepare('UPDATE interview_bookings SET status = ? WHERE id = ? AND status IN (' + activeList + ')'),
    listBookable: db.prepare(
      'SELECT a.id AS applicationId, r.id AS requestId, r.job_title AS jobTitle, r.panel_sizes AS panelSizes, p.position AS phasePosition, p.name AS phaseName, p.interviewer_kind AS interviewerKind,' +
      ' (SELECT COUNT(*) FROM interview_bookings d WHERE d.application_id = a.id AND d.phase_position = p.position AND d.status = ?) AS declinedCount' +
      ' FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id' +
      ' JOIN interview_template_phases p ON p.template_id = r.template_id AND p.interviewer_kind IN (?, ?)' +
      ' WHERE a.status = ? AND r.status = ?' +
      ' AND NOT EXISTS (SELECT 1 FROM interview_bookings b WHERE b.application_id = a.id AND b.phase_position = p.position AND b.status IN (' + activeList + '))' +
      ' ORDER BY a.id, p.position'
    ),
    release: db.prepare(
      "UPDATE interview_bookings SET status = ?, decline_reason = ?, responded_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status IN (" + activeList + ')'
    ),
    findBookedBy: db.prepare('SELECT booked_by AS bookedBy FROM interview_bookings WHERE id = ?'),
    listForHr: db.prepare('SELECT ' + rowColumns + rowJoins + ' ORDER BY b.id DESC LIMIT ?'),
    listForInterviewer: db.prepare(
      'SELECT ' + rowColumns + rowJoins + ' WHERE b.interviewer_id = ? AND b.status IN (' + activeList + ') AND b.interview_date >= ?' +
      ' ORDER BY b.interview_date, b.start_time LIMIT ?'
    ),
  };

  return {
    FindBookingContext(applicationId) {
      return ConvertRowToObject(statements.findContext.get(applicationId));
    },

    FindTemplatePhase(templateId, phasePosition) {
      return ConvertRowToObject(statements.findPhase.get(templateId, phasePosition));
    },

    ListActiveBookingsFrom(fromDate) {
      return statements.listActiveFrom.all(fromDate).map(ConvertRowToObject);
    },

    ListActiveBookingsForApplication(applicationId) {
      return statements.listActiveForApplication.all(applicationId).map(ConvertRowToObject);
    },

    ListDeclinedInterviewerIds(applicationId, phasePosition) {
      return statements.listDeclinedInterviewerIds.all(applicationId, phasePosition, BookingStatuses.DECLINED).map((row) => row.interviewerId);
    },

    ListLiveBookingsForPhase(applicationId, phasePosition) {
      return statements.listLiveForPhase.all(applicationId, phasePosition).map(ConvertRowToObject);
    },

    SetPanelSize(applicationId, phasePosition, panelSize) {
      statements.setPanelSize.run(panelSize, applicationId, phasePosition);
    },

    CancelLiveBookingsForPhase(applicationId, phasePosition) {
      return Number(statements.cancelLiveForPhase.run(BookingStatuses.CANCELLED, applicationId, phasePosition).changes);
    },

    InsertBooking(booking) {
      try {
        const result = statements.insert.run(booking.applicationId, booking.phasePosition, booking.interviewerId,
          booking.interviewDate, booking.startTime, booking.durationMinutes, BookingStatuses.PENDING, booking.bookedBy, booking.panelSize || PanelSizeLimits.DEFAULT);
        return { ok: true, bookingId: Number(result.lastInsertRowid) };
      } catch (error) {
        if (/UNIQUE constraint failed/i.test(String(error.message))) return { ok: false };
        throw error;
      }
    },

    FindBookingById(bookingId) {
      return ConvertRowToObject(statements.findById.get(bookingId));
    },

    RespondToBooking(bookingId, interviewerId, newStatus, declineReason) {
      return Number(statements.respond.run(newStatus, declineReason, bookingId, interviewerId, BookingStatuses.PENDING).changes) > 0;
    },

    CancelBooking(bookingId) {
      return Number(statements.cancel.run(BookingStatuses.CANCELLED, bookingId).changes) > 0;
    },

    CancelActiveBookingsForRequest(requestId) {
      return Number(statements.cancelForRequest.run(BookingStatuses.CANCELLED, requestId).changes);
    },

    ListActiveBookingsForRequest(requestId) {
      return statements.listActiveForRequest.all(requestId).map(ConvertRowToObject);
    },

    FindBookingParties(bookingId) {
      return ConvertRowToObject(statements.findParties.get(bookingId));
    },

    ListBookingsForCandidate(candidateId, fromDate, heldApplicationIds = []) {
      return statements.listForCandidate.all(candidateId, BookingStatuses.ACCEPTED, ApplicationStatuses.NOT_SELECTED, ApplicationStatuses.HIRED,
        JSON.stringify(heldApplicationIds), fromDate, BookingStatuses.PENDING, BookingLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    ListBookablePhases() {
      return statements.listBookable.all(BookingStatuses.DECLINED, InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, InterviewerKinds.HR_RECRUITER,
        ApplicationStatuses.SHORTLISTED, RequestStatuses.VACANCY_OPEN).map(ConvertRowToObject);
    },

    ListBookingsForHr() {
      return statements.listForHr.all(BookingLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    ListBookingsForInterviewer(interviewerId, fromDate) {
      return statements.listForInterviewer.all(interviewerId, fromDate, BookingLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    // The interviewer can no longer attend (account deactivated). The seat is freed and counts as declined for that phase.
    ReleaseBooking(bookingId, reason) {
      return Number(statements.release.run(BookingStatuses.DECLINED, reason, bookingId).changes) > 0;
    },

    FindBookedBy(bookingId) {
      const row = statements.findBookedBy.get(bookingId);
      return row ? row.bookedBy : null;
    },

    ListDeactivatedInterviewersWithUpcoming(fromDate) {
      // Prepared here, not at start-up, so a database without the users.is_active column is still usable.
      return db.prepare(
        'SELECT DISTINCT u.id AS id, u.display_name AS displayName FROM interview_bookings b JOIN users u ON u.id = b.interviewer_id' +
        ' WHERE u.is_active = 0 AND b.status IN (' + activeList + ') AND b.interview_date >= ?'
      ).all(fromDate).map(ConvertRowToObject);
    },

    RunAsOneUnit(work) {
      return RunInTransaction(db, work);
    },
  };
}

module.exports = { CreateInterviewBookingStore };
