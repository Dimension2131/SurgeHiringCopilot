'use strict';

// I keep the SQL for interview scores here. One row holds one interviewer's score and note for one rubric
// criterion of one booking, and saving again replaces it, so only the latest value is kept. Every value goes in
// as a bound parameter.
const { RunInTransaction } = require('./Transactions');
const { BookingStatuses } = require('../config/InterviewBookingRules');
const { ScoreLimits } = require('../config/InterviewScoringRules');

// I copy a database row into an ordinary object.
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// I create the table on first run and return the operations on it.
function CreateInterviewScoreStore(db) {
  // The limits come from my own constants, never from a request, so they are safe to build into the table.
  db.exec(
    'CREATE TABLE IF NOT EXISTS interview_scores (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' booking_id INTEGER NOT NULL REFERENCES interview_bookings(id) ON DELETE CASCADE,' +
    ' criterion_id INTEGER NOT NULL REFERENCES vacancy_rubric(id),' +
    ' score INTEGER NOT NULL CHECK (score BETWEEN ' + ScoreLimits.MIN_SCORE + ' AND ' + ScoreLimits.MAX_SCORE + '),' +
    ' note TEXT,' +
    " created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))," +
    " updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))," +
    ' UNIQUE (booking_id, criterion_id)' +
    ');'
  );

  // Every question about a booking needs the same facts: who interviews, when, and where the application stands.
  const contextColumns = 'b.id AS bookingId, b.application_id AS applicationId, b.phase_position AS phasePosition,' +
    ' b.interviewer_id AS interviewerId, u.display_name AS interviewerName, b.interview_date AS interviewDate,' +
    ' b.start_time AS startTime, b.status AS bookingStatus, a.status AS applicationStatus, r.id AS requestId,' +
    ' r.status AS requestStatus, r.template_id AS templateId, r.seniority AS seniority, r.job_title AS jobTitle, p.name AS phaseName,' +
    ' p.interviewer_kind AS interviewerKind';
  const contextJoins = ' FROM interview_bookings b JOIN vacancy_applications a ON a.id = b.application_id' +
    ' JOIN hiring_requests r ON r.id = a.request_id JOIN users u ON u.id = b.interviewer_id' +
    ' LEFT JOIN interview_template_phases p ON p.template_id = r.template_id AND p.position = b.phase_position';

  const statements = {
    findContext: db.prepare('SELECT ' + contextColumns + contextJoins + ' WHERE b.id = ?'),
    listAccepted: db.prepare(
      'SELECT ' + contextColumns + ', (SELECT COUNT(*) FROM interview_scores s WHERE s.booking_id = b.id) AS scoredCount' +
      contextJoins + ' WHERE b.interviewer_id = ? AND b.status = ? AND b.interview_date <= ?' +
      ' ORDER BY b.interview_date DESC, b.start_time DESC LIMIT ?'
    ),
    listScores: db.prepare('SELECT criterion_id AS criterionId, score, note, updated_at AS updatedAt FROM interview_scores WHERE booking_id = ?'),
    saveScore: db.prepare(
      'INSERT INTO interview_scores (booking_id, criterion_id, score, note) VALUES (?, ?, ?, ?)' +
      " ON CONFLICT (booking_id, criterion_id) DO UPDATE SET score = excluded.score, note = excluded.note, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"
    ),
    listPhaseSets: db.prepare(
      'SELECT s.set_code AS code, s.criterion_names AS criterionNames FROM interview_template_phases p' +
      ' JOIN interview_template_phase_sets s ON s.phase_id = p.id WHERE p.template_id = ? AND p.position = ? ORDER BY s.id'
    ),
    findScore: db.prepare('SELECT criterion_id AS criterionId, score, note, updated_at AS updatedAt FROM interview_scores WHERE booking_id = ? AND criterion_id = ?'),
  };

  return {
    // I find one booking with its phase, interviewer and the stage of its application and vacancy.
    FindScoringContext(bookingId) {
      return ConvertRowToObject(statements.findContext.get(bookingId));
    },

    // I list one interviewer's accepted bookings up to a date, newest first, with how many criteria are scored.
    ListAcceptedBookingsUpTo(interviewerId, lastDate) {
      return statements.listAccepted.all(interviewerId, BookingStatuses.ACCEPTED, lastDate, ScoreLimits.LIST_MAX_ROWS).map(ConvertRowToObject);
    },

    // I list the criteria sets stored on one template phase, each with the criterion names it is limited to (an
    // empty list means the whole set). A phase that was never given a set, or a template that no longer has
    // that position, returns an empty list, and the caller treats that as "criteria not set".
    ListPhaseSets(templateId, phasePosition) {
      return statements.listPhaseSets.all(templateId, phasePosition).map((set) => ({ code: set.code, criterionNames: JSON.parse(set.criterionNames) }));
    },

    // I list the scores saved for one booking.
    ListScoresForBooking(bookingId) {
      return statements.listScores.all(bookingId).map(ConvertRowToObject);
    },

    // I save a score and note, replacing any earlier value for the same criterion, and return what is now stored.
    SaveScore(bookingId, criterionId, score, note) {
      statements.saveScore.run(bookingId, criterionId, score, note);
      return ConvertRowToObject(statements.findScore.get(bookingId, criterionId));
    },

    // I run several steps as one unit, so a score is checked and saved together or not at all.
    RunAsOneUnit(work) {
      return RunInTransaction(db, work);
    },
  };
}

module.exports = { CreateInterviewScoreStore };
