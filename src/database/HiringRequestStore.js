'use strict';

// All the SQL for hiring requests lives here, next to Database.js, and every value goes in through a
// bound ? parameter exactly like the user queries, so nothing a person types is ever joined into SQL.
const {
  RequestStatuses, ReasonLabels, SeniorityLabels, WorkArrangementLabels,
} = require('../config/RequestWorkflow');
const { RunInTransaction } = require('./Transactions');
const { ToSqlList, CheckTableIsCurrent } = require('./SchemaHelpers');

// The columns I read for a request, with friendly names, joined to the person who asked for it.
// This text is fixed in my code (never built from input), so it is safe to reuse in several queries.
const RequestColumns =
  'SELECT r.id, r.requested_by AS requestedBy, u.display_name AS requesterName, u.username AS requesterUsername,' +
  ' r.job_title AS jobTitle, r.team, r.positions, r.reason, r.seniority, r.location,' +
  ' r.work_arrangement AS workArrangement, r.job_role_id AS jobRoleId, jr.name AS jobRoleName,' +
  ' r.target_start_date AS targetStartDate, r.template_id AS templateId, t.name AS templateName,' +
  ' r.original_description AS originalDescription,' +
  ' r.job_description AS jobDescription, r.status, r.created_at AS createdAt, r.updated_at AS updatedAt' +
  ' FROM hiring_requests r JOIN users u ON u.id = r.requested_by' +
  ' JOIN interview_templates t ON t.id = r.template_id' +
  ' JOIN job_roles jr ON jr.id = r.job_role_id';

// Creates the two tables the first time the app runs: one row per request, and one row per thing that
// happened to it (the history). The CHECK rules make the database itself refuse an unknown status,
// reason, seniority or work arrangement, as a second line of defence behind the validation.
function CreateHiringRequestTables(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS hiring_requests (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' requested_by INTEGER NOT NULL REFERENCES users(id),' +
    ' job_title TEXT NOT NULL,' +
    ' team TEXT NOT NULL,' +
    ' positions INTEGER NOT NULL CHECK (positions BETWEEN 1 AND 50),' +
    ' reason TEXT NOT NULL CHECK (reason IN (' + ToSqlList(Object.keys(ReasonLabels)) + ')),' +
    ' seniority TEXT NOT NULL CHECK (seniority IN (' + ToSqlList(Object.keys(SeniorityLabels)) + ')),' +
    ' location TEXT NOT NULL,' +
    ' work_arrangement TEXT NOT NULL CHECK (work_arrangement IN (' + ToSqlList(Object.keys(WorkArrangementLabels)) + ')),' +
    ' job_role_id INTEGER NOT NULL REFERENCES job_roles(id),' +
    ' target_start_date TEXT NOT NULL,' +
    ' template_id INTEGER NOT NULL REFERENCES interview_templates(id),' +
    ' original_description TEXT NOT NULL,' +
    ' job_description TEXT NOT NULL,' +
    ' status TEXT NOT NULL CHECK (status IN (' + ToSqlList(Object.values(RequestStatuses)) + ')),' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    " updated_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');' +
    'CREATE TABLE IF NOT EXISTS hiring_request_events (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' request_id INTEGER NOT NULL REFERENCES hiring_requests(id),' +
    ' actor_id INTEGER NOT NULL REFERENCES users(id),' +
    ' event_type TEXT NOT NULL,' +
    ' from_status TEXT,' +
    ' to_status TEXT,' +
    ' comment TEXT,' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_hiring_requests_owner ON hiring_requests(requested_by);' +
    'CREATE INDEX IF NOT EXISTS idx_hiring_request_events_request ON hiring_request_events(request_id);'
  );

  // If these tables came from an older version of the app they are missing columns the code now needs, so I
  // stop with a clear instruction instead of letting every save fail with a confusing error.
  CheckTableIsCurrent(db, 'hiring_requests', 'job_role_id');
}

// SQLite returns special row objects; I copy each into an ordinary object (empty results stay undefined).
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// Creates the tables and returns the operations the rest of the app may use for hiring requests.
// Several of them take the status the caller last saw ("expectedStatus"), and only change the request if
// it is still in that status. That way two people acting at the same moment cannot overwrite each other.
function CreateHiringRequestStore(db) {
  CreateHiringRequestTables(db);

  const statements = {
    insertRequest: db.prepare(
      'INSERT INTO hiring_requests (requested_by, job_title, team, positions, reason, seniority, location,' +
      ' work_arrangement, job_role_id, target_start_date, template_id, original_description, job_description, status)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    insertEvent: db.prepare(
      'INSERT INTO hiring_request_events (request_id, actor_id, event_type, from_status, to_status, comment) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    findById: db.prepare(RequestColumns + ' WHERE r.id = ?'),
    listAll: db.prepare(RequestColumns + ' ORDER BY r.updated_at DESC, r.id DESC'),
    listByOwner: db.prepare(RequestColumns + ' WHERE r.requested_by = ? ORDER BY r.updated_at DESC, r.id DESC'),
    listEvents: db.prepare(
      'SELECT e.id, e.event_type AS eventType, e.from_status AS fromStatus, e.to_status AS toStatus, e.comment,' +
      ' e.created_at AS createdAt, u.display_name AS actorName, u.role AS actorRole' +
      ' FROM hiring_request_events e JOIN users u ON u.id = e.actor_id WHERE e.request_id = ? ORDER BY e.id'
    ),
    updateByOwner: db.prepare(
      "UPDATE hiring_requests SET job_title = ?, team = ?, positions = ?, reason = ?, seniority = ?, location = ?," +
      " work_arrangement = ?, job_role_id = ?, target_start_date = ?, template_id = ?, job_description = ?," +
      " status = ?, updated_at = datetime('now')" +
      " WHERE id = ? AND status = ?"
    ),
    updateDescription: db.prepare(
      "UPDATE hiring_requests SET job_description = ?, updated_at = datetime('now') WHERE id = ? AND status = ?"
    ),
    updateStatus: db.prepare(
      "UPDATE hiring_requests SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ?"
    ),
  };

  return {
    // Saves a new request (status SUBMITTED) together with its first history entry. The Project Leader's
    // job description is stored twice: once as the untouchable original draft, and once as the current
    // version that HR may edit. Returns { ok: true, id }.
    CreateRequest(requestedBy, values) {
      return RunInTransaction(db, () => {
        const info = statements.insertRequest.run(
          requestedBy, values.jobTitle, values.team, values.positions, values.reason, values.seniority,
          values.location, values.workArrangement, values.jobRoleId, values.targetStartDate, values.templateId,
          values.jobDescription, values.jobDescription, RequestStatuses.SUBMITTED
        );
        const id = Number(info.lastInsertRowid);
        statements.insertEvent.run(id, requestedBy, 'SUBMITTED', null, RequestStatuses.SUBMITTED, null);
        return { ok: true, id };
      });
    },

    // Finds one request (with who asked for it), or undefined if there is none.
    FindById(id) {
      return ConvertRowToObject(statements.findById.get(id));
    },

    // Lists every request, most recently updated first. For HR, IT admins and management.
    ListAll() {
      return statements.listAll.all().map(ConvertRowToObject);
    },

    // Lists only the requests one person created. For Project Leaders, who must not see each other's.
    ListByOwner(userId) {
      return statements.listByOwner.all(userId).map(ConvertRowToObject);
    },

    // Lists everything that happened to a request, oldest first, for the history on the detail page.
    ListEvents(requestId) {
      return statements.listEvents.all(requestId).map(ConvertRowToObject);
    },

    // Saves the Project Leader's changes to their own request, optionally moving it to a new status (a
    // request that was sent back becomes SUBMITTED again), and records it in the history. Returns
    // { ok: false, reason: 'changed' } if the request was no longer in the status the caller expected.
    UpdateOwnedRequest({ id, actorId, expectedStatus, newStatus, eventType, values, comment }) {
      return RunInTransaction(db, () => {
        const info = statements.updateByOwner.run(
          values.jobTitle, values.team, values.positions, values.reason, values.seniority, values.location,
          values.workArrangement, values.jobRoleId, values.targetStartDate, values.templateId, values.jobDescription,
          newStatus, id, expectedStatus
        );
        if (Number(info.changes) === 0) {
          return { ok: false, reason: 'changed' };
        }
        statements.insertEvent.run(id, actorId, eventType, expectedStatus, newStatus, comment);
        return { ok: true };
      });
    },

    // Saves HR's edit of the job description and records it in the history. The original draft is never
    // touched. Returns { ok: false, reason: 'changed' } if the status moved on in the meantime.
    UpdateDescription({ id, actorId, expectedStatus, description, comment }) {
      return RunInTransaction(db, () => {
        const info = statements.updateDescription.run(description, id, expectedStatus);
        if (Number(info.changes) === 0) {
          return { ok: false, reason: 'changed' };
        }
        statements.insertEvent.run(id, actorId, 'DESCRIPTION_EDITED', expectedStatus, expectedStatus, comment);
        return { ok: true };
      });
    },

    // Moves a request to a new status and records who did it and why. Returns { ok: false,
    // reason: 'changed' } if someone else already moved it, so a decision is never applied twice.
    ChangeStatus({ id, actorId, expectedStatus, newStatus, comment }) {
      return RunInTransaction(db, () => {
        const info = statements.updateStatus.run(newStatus, id, expectedStatus);
        if (Number(info.changes) === 0) {
          return { ok: false, reason: 'changed' };
        }
        statements.insertEvent.run(id, actorId, 'STATUS_CHANGED', expectedStatus, newStatus, comment);
        return { ok: true };
      });
    },
  };
}

module.exports = { CreateHiringRequestStore };
