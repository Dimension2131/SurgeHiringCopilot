'use strict';

// I keep all the SQL for job requisitions here, next to Database.js. Every value goes in through a bound ?
// parameter exactly like the user queries, so nothing a person types is ever joined into SQL.
const {
  RequestStatuses, RetiredStatuses, ReasonLabels, SeniorityLabels, WorkArrangementLabels,
} = require('../config/RequestWorkflow');
const { RunInTransaction } = require('./Transactions');
const { ToSqlList, CheckTableIsCurrent, ColumnExists, AddColumnIfMissing } = require('./SchemaHelpers');

// These are the columns I read for a requisition, with friendly names, joined to the person who asked for
// it, the hiring manager, the job role and the template. The hiring manager is a LEFT JOIN so a requisition
// can never drop out of a list just because that column is empty; the startup backfill fills it for every
// row. This text is fixed in my code (never built from input), so it is safe to reuse in several queries.
const RequestColumns =
  'SELECT r.id, r.requested_by AS requestedBy, u.display_name AS requesterName, u.username AS requesterUsername,' +
  ' r.hiring_manager_id AS hiringManagerId, hm.display_name AS hiringManagerName,' +
  ' r.job_title AS jobTitle, r.positions, r.reason, r.seniority, r.location,' +
  ' r.work_arrangement AS workArrangement, r.job_role_id AS jobRoleId, jr.name AS jobRoleName,' +
  ' r.target_start_date AS targetStartDate, r.template_id AS templateId, t.name AS templateName, r.panel_sizes AS panelSizes,' +
  ' r.original_description AS originalDescription,' +
  ' r.job_description AS jobDescription, r.status, r.created_at AS createdAt, r.updated_at AS updatedAt, r.closed_at AS closedAt' +
  ' FROM hiring_requests r JOIN users u ON u.id = r.requested_by' +
  ' JOIN interview_templates t ON t.id = r.template_id' +
  ' JOIN job_roles jr ON jr.id = r.job_role_id' +
  ' LEFT JOIN users hm ON hm.id = r.hiring_manager_id';

// I define the requisitions table here. It takes the table name so the upgrade below can build a fresh
// copy under a temporary name. The CHECK rules make the database itself refuse an unknown status, reason,
// seniority or work arrangement, as a second line of defence behind the validation.
function RequestTableDefinition(tableName) {
  return 'CREATE TABLE IF NOT EXISTS ' + tableName + ' (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' requested_by INTEGER NOT NULL REFERENCES users(id),' +
    ' hiring_manager_id INTEGER REFERENCES users(id),' +
    ' job_title TEXT NOT NULL,' +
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
    " updated_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    ' closed_at TEXT' +
    ');';
}

// These are the columns I copy from an old requisitions table into the new one. The text is fixed in my own code.
const CopiedColumns = 'id, requested_by, hiring_manager_id, job_title, positions, reason, seniority, location, work_arrangement,' +
  ' job_role_id, target_start_date, template_id, original_description, job_description, status, created_at, updated_at, closed_at';

// I upgrade a requisitions table made by an older version of the app, whose CHECK rule only knows the old
// statuses (including APPROVED and DECLINED). SQLite cannot change a CHECK rule in place, so I follow
// SQLite's own recipe: build a new table, copy the rows across, drop the old table and rename the new one.
// Requisitions that were APPROVED or DECLINED (statuses that no longer exist) are removed together with
// their history, because the app can no longer show them; every other requisition and its history is kept exactly as it was.
// The swap happens in one transaction, so a failure leaves the old table untouched. I return how many old
// requisitions were removed.
function UpgradeStatusRule(db) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'hiring_requests'").get();
  if (!table || table.sql.includes("'" + RequestStatuses.REQUIREMENTS_ANALYSIS + "'")) {
    return 0;
  }

  // Foreign key checks must be off while the table is swapped (and this setting can only change outside a
  // transaction). I check every link by hand before committing instead.
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    return RunInTransaction(db, () => {
      const retired = ToSqlList(RetiredStatuses);
      db.exec('DELETE FROM hiring_request_events WHERE request_id IN (SELECT id FROM hiring_requests WHERE status IN (' + retired + '));');
      const removed = Number(db.prepare('DELETE FROM hiring_requests WHERE status IN (' + retired + ')').run().changes);
      db.exec('DROP TABLE IF EXISTS hiring_requests_upgrade;');
      db.exec(RequestTableDefinition('hiring_requests_upgrade'));
      db.exec('INSERT INTO hiring_requests_upgrade (' + CopiedColumns + ') SELECT ' + CopiedColumns + ' FROM hiring_requests;');
      db.exec('DROP TABLE hiring_requests;');
      db.exec('ALTER TABLE hiring_requests_upgrade RENAME TO hiring_requests;');
      db.exec('CREATE INDEX IF NOT EXISTS idx_hiring_requests_owner ON hiring_requests(requested_by);');
      db.exec('CREATE INDEX IF NOT EXISTS idx_hiring_requests_hiring_manager ON hiring_requests(hiring_manager_id);');
      if (db.prepare('PRAGMA foreign_key_check').all().length > 0) {
        throw new Error('Upgrading the hiring_requests table would break links between tables, so nothing was changed.');
      }
      return { ok: true, removed };
    }).removed;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

// I create the two tables the first time the app runs: one row per requisition, and one row per thing that
// happened to it (the history, which also timestamps every status change). Then I upgrade an older table if
// needed. I return how many retired requisitions the upgrade removed (0 almost always).
function CreateHiringRequestTables(db) {
  db.exec(
    RequestTableDefinition('hiring_requests') +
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

  // A table from a much older version (before job roles existed) cannot be upgraded automatically, so I stop
  // with a clear instruction instead of letting every save fail with a confusing error.
  CheckTableIsCurrent(db, 'hiring_requests', 'job_role_id');
  // Requisitions no longer have a team, so I drop the old column (it was required, which would block new saves).
  if (ColumnExists(db, 'hiring_requests', 'team')) {
    db.exec('ALTER TABLE hiring_requests DROP COLUMN team');
  }
  // Every requisition has an assigned hiring manager. Older tables do not have the column, so I add it to a table that
  // already exists, and give every requisition without one its own Project Leader as hiring manager (the
  // default). I do this before the status upgrade, because that rebuild copies this column across too.
  AddColumnIfMissing(db, 'hiring_requests', 'hiring_manager_id', 'INTEGER REFERENCES users(id)');
  AddColumnIfMissing(db, 'hiring_requests', 'closed_at', 'TEXT');
  db.exec('UPDATE hiring_requests SET hiring_manager_id = requested_by WHERE hiring_manager_id IS NULL;');
  db.exec("UPDATE hiring_requests SET closed_at = updated_at WHERE status IN ('FILLED', 'WITHDRAWN') AND closed_at IS NULL;");
  db.exec('CREATE INDEX IF NOT EXISTS idx_hiring_requests_hiring_manager ON hiring_requests(hiring_manager_id);');
  const removed = UpgradeStatusRule(db);
  // Panel sizes come after the rebuild above, so that rebuild cannot drop them.
  AddColumnIfMissing(db, 'hiring_requests', 'panel_sizes', "TEXT NOT NULL DEFAULT '{}'");
  // I stamp every closed vacancy, including status changes made by a later phase through a direct store update.
  db.exec("CREATE TRIGGER IF NOT EXISTS trg_hiring_requests_closed_at AFTER UPDATE OF status ON hiring_requests WHEN NEW.status IN ('FILLED', 'WITHDRAWN') AND NEW.closed_at IS NULL BEGIN UPDATE hiring_requests SET closed_at = datetime('now') WHERE id = NEW.id; END;");
  return removed;
}

// SQLite returns special row objects; I copy each into an ordinary object (empty results stay undefined).
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// I create the tables and return the operations the rest of the app may use for job requisitions. Several
// of them take the status the caller last saw ("expectedStatus") and only change the requisition if it is
// still in that status. That way two people acting at the same moment cannot overwrite each other.
function CreateHiringRequestStore(db) {
  const removedOnUpgrade = CreateHiringRequestTables(db);

  const statements = {
    insertRequest: db.prepare(
      'INSERT INTO hiring_requests (requested_by, hiring_manager_id, job_title, positions, reason, seniority, location,' +
      ' work_arrangement, job_role_id, target_start_date, template_id, original_description, job_description, status, panel_sizes)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    insertEvent: db.prepare(
      'INSERT INTO hiring_request_events (request_id, actor_id, event_type, from_status, to_status, comment) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    findById: db.prepare(RequestColumns + ' WHERE r.id = ?'),
    listAll: db.prepare(RequestColumns + ' ORDER BY r.updated_at DESC, r.id DESC'),
    listByOwner: db.prepare(RequestColumns + ' WHERE r.requested_by = ? ORDER BY r.updated_at DESC, r.id DESC'),
    listByOwnerOrHiringManager: db.prepare(RequestColumns + ' WHERE r.requested_by = ? OR r.hiring_manager_id = ? ORDER BY r.updated_at DESC, r.id DESC'),
    listEvents: db.prepare(
      'SELECT e.id, e.event_type AS eventType, e.from_status AS fromStatus, e.to_status AS toStatus, e.comment,' +
      ' e.created_at AS createdAt, u.display_name AS actorName, u.role AS actorRole' +
      ' FROM hiring_request_events e JOIN users u ON u.id = e.actor_id WHERE e.request_id = ? ORDER BY e.id'
    ),
    updateByOwner: db.prepare(
      "UPDATE hiring_requests SET job_title = ?, positions = ?, reason = ?, seniority = ?, location = ?," +
      " work_arrangement = ?, job_role_id = ?, target_start_date = ?, template_id = ?, hiring_manager_id = ?, job_description = ?," +
      " original_description = ?," +
      " status = ?, panel_sizes = ?, updated_at = datetime('now')" +
      " WHERE id = ? AND status = ?"
    ),
    updateStatus: db.prepare(
      "UPDATE hiring_requests SET status = ?, updated_at = datetime('now'), closed_at = CASE WHEN ? IN ('FILLED', 'WITHDRAWN') THEN COALESCE(closed_at, datetime('now')) ELSE closed_at END WHERE id = ? AND status = ?"
    ),
  };

  return {
    // This is how many old APPROVED or DECLINED requisitions I removed when this database was upgraded on this
    // start (0 if no upgrade was needed). The server can log it; the tests check it.
    removedOnUpgrade,

    // I save a new requisition (status SUBMITTED) together with its first history entry. The service has already
    // worked out the hiring manager (the Project Leader unless they named someone else). I store the job
    // description twice: older versions let HR edit the current copy. That is gone, so for new requisitions both
    // copies are the same; only upgraded rows can still show an earlier HR edit. I return { ok: true, id }.
    CreateRequest(requestedBy, values) {
      return RunInTransaction(db, () => {
        const info = statements.insertRequest.run(
          requestedBy, values.hiringManagerId, values.jobTitle, values.positions, values.reason, values.seniority,
          values.location, values.workArrangement, values.jobRoleId, values.targetStartDate, values.templateId,
          values.jobDescription, values.jobDescription, RequestStatuses.SUBMITTED, values.panelSizes || '{}'
        );
        const id = Number(info.lastInsertRowid);
        statements.insertEvent.run(id, requestedBy, 'SUBMITTED', null, RequestStatuses.SUBMITTED, null);
        return { ok: true, id };
      });
    },

    // I find one requisition (with who asked for it), or undefined if there is none.
    FindById(id) {
      return ConvertRowToObject(statements.findById.get(id));
    },

    // I list every requisition, most recently updated first. I use this for HR and management.
    ListAll() {
      return statements.listAll.all().map(ConvertRowToObject);
    },

    // I list only the requisitions one person created. Project Leaders use this, because they must not see each other's.
    ListByOwner(userId) {
      return statements.listByOwner.all(userId).map(ConvertRowToObject);
    },

    // I list the requisitions that name one person as their hiring manager. Hiring managers use this, and they
    // only ever see these.
    ListByOwnerOrHiringManager(userId) {
      return statements.listByOwnerOrHiringManager.all(userId, userId).map(ConvertRowToObject);
    },

    // I list open requisitions whose hiring manager can no longer decide: deactivated, or moved to another role.
    ListOpenWithUnavailableManager() {
      return db.prepare('SELECT r.id AS vacancyId, r.job_title AS jobTitle, r.requested_by AS requestedBy, r.job_role_id AS jobRoleId, m.display_name AS managerName' +
        ' FROM hiring_requests r JOIN users m ON m.id = r.hiring_manager_id' +
        " WHERE r.status = 'VACANCY_OPEN' AND (m.is_active = 0 OR m.role <> 'PROJECT_LEADER')").all();
    },

    // I list who may take over: active Project Leaders of the job role, and the requisition's own Project Leader.
    ListReplacementManagers(requestedBy, jobRoleId) {
      return db.prepare('SELECT id, display_name AS displayName FROM users WHERE is_active = 1' +
        " AND role = 'PROJECT_LEADER' AND (job_role_id = ? OR id = ?) ORDER BY display_name").all(jobRoleId, requestedBy);
    },

    // I change the hiring manager and write it into the history in the same transaction.
    ReplaceHiringManager(requestId, managerId, actorId, comment) {
      return RunInTransaction(db, () => {
        db.prepare('UPDATE hiring_requests SET hiring_manager_id = ? WHERE id = ?').run(managerId, requestId);
        db.prepare("INSERT INTO hiring_request_events (request_id, actor_id, event_type, from_status, to_status, comment) VALUES (?, ?, 'HIRING_MANAGER_CHANGED', 'VACANCY_OPEN', 'VACANCY_OPEN', ?)")
          .run(requestId, actorId, comment);
        return { ok: true };
      });
    },

    // I list everything that happened to a requisition, oldest first, for the history on the detail page.
    ListEvents(requestId) {
      return statements.listEvents.all(requestId).map(ConvertRowToObject);
    },

    // I save the Project Leader's changes to their own requisition, optionally moving it to a new status (a
    // sent-back requisition becomes SUBMITTED again), and I record it in the history. The Project Leader's
    // latest text becomes both the current and the original job description, because HR no longer edits it. I
    // return { ok: false, reason: 'changed' } if the requisition was no longer in the status the caller expected.
    UpdateOwnedRequest({ id, actorId, expectedStatus, newStatus, eventType, values, comment }) {
      return RunInTransaction(db, () => {
        const info = statements.updateByOwner.run(
          values.jobTitle, values.positions, values.reason, values.seniority, values.location,
          values.workArrangement, values.jobRoleId, values.targetStartDate, values.templateId, values.hiringManagerId,
          values.jobDescription, values.jobDescription, newStatus, values.panelSizes || '{}', id, expectedStatus
        );
        if (Number(info.changes) === 0) {
          return { ok: false, reason: 'changed' };
        }
        statements.insertEvent.run(id, actorId, eventType, expectedStatus, newStatus, comment);
        return { ok: true };
      });
    },

    // I mark a requisition FILLED and write the history entry, but I do not open my own transaction: I am only called
    // from inside a unit that already holds one (the HR send), so the closing and the send are saved together.
    MarkFilledInsideUnit({ id, actorId, comment, eventType }) {
      const info = statements.updateStatus.run(RequestStatuses.FILLED, RequestStatuses.FILLED, id, RequestStatuses.VACANCY_OPEN);
      if (Number(info.changes) === 0) return { ok: false, reason: 'changed' };
      statements.insertEvent.run(id, actorId, eventType, RequestStatuses.VACANCY_OPEN, RequestStatuses.FILLED, comment);
      return { ok: true };
    },

    // I move a requisition to a new status and record who did it and why. I return { ok: false, reason:
    // 'changed' } if someone else already moved it, so a decision is never applied twice. The history entry gets
    // the given event type (SENT_BACK, PROCEEDED, WITHDRAWN...), or STATUS_CHANGED.
    ChangeStatus({ id, actorId, expectedStatus, newStatus, comment, eventType }) {
      return RunInTransaction(db, () => {
        const info = statements.updateStatus.run(newStatus, newStatus, id, expectedStatus);
        if (Number(info.changes) === 0) {
          return { ok: false, reason: 'changed' };
        }
        statements.insertEvent.run(id, actorId, eventType || 'STATUS_CHANGED', expectedStatus, newStatus, comment);
        return { ok: true };
      });
    },
  };
}

module.exports = { CreateHiringRequestStore };
