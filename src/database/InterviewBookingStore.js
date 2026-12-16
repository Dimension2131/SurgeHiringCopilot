'use strict';

// I keep the SQL for interview bookings here. A booking ties one application and one template phase to one
// interviewer at one date and time. A phase run by a panel has one booking per member, all at the same date and time,
// and every one of them records the panel size HR booked. Every value goes in as a bound parameter.
const { ToSqlList, AddColumnIfMissing } = require('./SchemaHelpers');
const { RunInTransaction } = require('./Transactions');
const { BookingStatuses, ActiveBookingStatuses, BookingLimits } = require('../config/InterviewBookingRules');
const { PanelSizeLimits } = require('../config/PanelRules');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');

// I copy a database row into an ordinary object.
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// I create the table on first run and return the operations on it.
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
    // These two indexes are my last line of defence: one live booking per interviewer in an application phase, and one
    // live booking per interviewer start time. The service checks overlaps first; these stop a race.
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_interview_bookings_one_per_member ON interview_bookings(application_id, phase_position, interviewer_id) WHERE status IN (' + activeList + ');' +
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_interview_bookings_one_per_slot ON interview_bookings(interviewer_id, interview_date, start_time) WHERE status IN (' + activeList + ');' +
    'CREATE INDEX IF NOT EXISTS idx_interview_bookings_interviewer ON interview_bookings(interviewer_id, interview_date);'
  );

  // A table made by Phase 10a has no candidate acceptance column yet, so I add it.
  AddColumnIfMissing(db, 'interview_bookings', 'candidate_accepted_at', 'TEXT');
  // A table made before panels has no panel size (every old booking is a panel of one) and still has the old index that
  // allowed only one live booking per phase, which would stop a second panel member from being saved. I drop it.
  AddColumnIfMissing(db, 'interview_bookings', 'panel_size', 'INTEGER NOT NULL DEFAULT 1');
  db.exec('DROP INDEX IF EXISTS idx_interview_bookings_one_per_phase');
  // The suggested panel size lives on the requisition. Its own store adds the column too; I add it here only so a
  // database that has the booking table alone can still be read, and it changes nothing when the column is there.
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
    // The candidate sees an interview only once every member of its panel has accepted it, and only while the application
    // is still going. A panel is one entry (its first booking), and it counts only when no seat is empty after a decline.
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
      'SELECT a.id AS applicationId, r.id AS requestId, r.job_title AS jobTitle, r.panel_sizes AS panelSizes, p.position AS phasePosition, p.name AS phaseName,' +
      ' (SELECT COUNT(*) FROM interview_bookings d WHERE d.application_id = a.id AND d.phase_position = p.position AND d.status = ?) AS declinedCount' +
      ' FROM vacancy_applications a JOIN hiring_requests r ON r.id = a.request_id' +
      ' JOIN interview_template_phases p ON p.template_id = r.template_id AND p.interviewer_kind = ?' +
      ' WHERE a.status = ? AND r.status = ?' +
      ' AND NOT EXISTS (SELECT 1 FROM interview_bookings b WHERE b.application_id = a.id AND b.phase_position = p.position AND b.status IN (' + activeList + '))' +
      ' ORDER BY a.id, p.position'
    ),
    listForHr: db.prepare('SELECT ' + rowColumns + rowJoins + ' ORDER BY b.id DESC LIMIT ?'),
    listForInterviewer: db.prepare(
      'SELECT ' + rowColumns + rowJoins + ' WHERE b.interviewer_id = ? AND b.status IN (' + activeList + ') AND b.interview_date >= ?' +
      ' ORDER BY b.interview_date, b.start_time LIMIT ?'
    ),
  };

  return {
    // I find what the booking rules need to know about one application and its requisition.
    FindBookingContext(applicationId) {
      return ConvertRowToObject(statements.findContext.get(applicationId));
    },

    // I find one phase of a template.
    FindTemplatePhase(templateId, phasePosition) {
      return ConvertRowToObject(statements.findPhase.get(templateId, phasePosition));
    },

    // I list the interviews that still hold somebody's time, from a date onwards.
    ListActiveBookingsFrom(fromDate) {
      return statements.listActiveFrom.all(fromDate).map(ConvertRowToObject);
    },

    // I list the live bookings of one application, across all its phases.
    ListActiveBookingsForApplication(applicationId) {
      return statements.listActiveForApplication.all(applicationId).map(ConvertRowToObject);
    },

    // I list everyone who already declined this phase for this application.
    ListDeclinedInterviewerIds(applicationId, phasePosition) {
      return statements.listDeclinedInterviewerIds.all(applicationId, phasePosition, BookingStatuses.DECLINED).map((row) => row.interviewerId);
    },

    // I list the live bookings of one application phase, the members of its panel, oldest first.
    ListLiveBookingsForPhase(applicationId, phasePosition) {
      return statements.listLiveForPhase.all(applicationId, phasePosition).map(ConvertRowToObject);
    },

    // I change the panel size recorded on the live bookings of one application phase, when a member is removed.
    SetPanelSize(applicationId, phasePosition, panelSize) {
      statements.setPanelSize.run(panelSize, applicationId, phasePosition);
    },

    // I cancel every live booking of one application phase, which is how a whole panel is cancelled.
    CancelLiveBookingsForPhase(applicationId, phasePosition) {
      return Number(statements.cancelLiveForPhase.run(BookingStatuses.CANCELLED, applicationId, phasePosition).changes);
    },

    // I save a new pending booking. A clash with the unique indexes comes back as { ok: false } and not as a crash.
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

    // I find one booking by id.
    FindBookingById(bookingId) {
      return ConvertRowToObject(statements.findById.get(bookingId));
    },

    // I let an interviewer answer their own pending booking. It changes nothing if it was already answered.
    RespondToBooking(bookingId, interviewerId, newStatus, declineReason) {
      return Number(statements.respond.run(newStatus, declineReason, bookingId, interviewerId, BookingStatuses.PENDING).changes) > 0;
    },

    // I cancel a booking that is still pending or accepted.
    CancelBooking(bookingId) {
      return Number(statements.cancel.run(BookingStatuses.CANCELLED, bookingId).changes) > 0;
    },

    // I cancel every pending or accepted booking on one vacancy when it closes, so no interviewer's time stays held
    // for a vacancy that no longer exists. I return how many I cancelled.
    CancelActiveBookingsForRequest(requestId) {
      return Number(statements.cancelForRequest.run(BookingStatuses.CANCELLED, requestId).changes);
    },

    // I list the live bookings of one vacancy, so people can be told before it closes and they are cancelled.
    ListActiveBookingsForRequest(requestId) {
      return statements.listActiveForRequest.all(requestId).map(ConvertRowToObject);
    },

    // I find who an interview is for and who booked it, for the messages sent about it.
    FindBookingParties(bookingId) {
      return ConvertRowToObject(statements.findParties.get(bookingId));
    },

    // I list the interviews a candidate may see: accepted by the interviewer, not yet past, application still going. A
    // finished application keeps showing its interviews while its outcome is unsent (heldApplicationIds), so the list
    // changes only when HR sends the outcome.
    ListBookingsForCandidate(candidateId, fromDate, heldApplicationIds = []) {
      return statements.listForCandidate.all(candidateId, BookingStatuses.ACCEPTED, ApplicationStatuses.NOT_SELECTED, ApplicationStatuses.HIRED,
        JSON.stringify(heldApplicationIds), fromDate, BookingStatuses.PENDING, BookingLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    // I list shortlisted applications on open vacancies with each interviewer-run phase that has no live booking.
    ListBookablePhases() {
      return statements.listBookable.all(BookingStatuses.DECLINED, InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL,
        ApplicationStatuses.SHORTLISTED, RequestStatuses.VACANCY_OPEN).map(ConvertRowToObject);
    },

    // I list recent bookings for HR, newest first.
    ListBookingsForHr() {
      return statements.listForHr.all(BookingLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    // I list one interviewer's live upcoming bookings.
    ListBookingsForInterviewer(interviewerId, fromDate) {
      return statements.listForInterviewer.all(interviewerId, fromDate, BookingLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    // I run several steps as one unit, so a booking is checked and saved together or not at all.
    RunAsOneUnit(work) {
      return RunInTransaction(db, work);
    },
  };
}

module.exports = { CreateInterviewBookingStore };
