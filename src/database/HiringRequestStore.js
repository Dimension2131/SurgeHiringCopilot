'use strict';

const {
  RequestStatuses, RetiredStatuses, ReasonLabels, SeniorityLabels, WorkArrangementLabels,
} = require('../config/RequestWorkflow');
const { RunInTransaction } = require('./Transactions');
const { ToSqlList, CheckTableIsCurrent, ColumnExists, AddColumnIfMissing } = require('./SchemaHelpers');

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

const CopiedColumns = 'id, requested_by, hiring_manager_id, job_title, positions, reason, seniority, location, work_arrangement,' +
  ' job_role_id, target_start_date, template_id, original_description, job_description, status, created_at, updated_at, closed_at';

function UpgradeStatusRule(db) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'hiring_requests'").get();
  if (!table || table.sql.includes("'" + RequestStatuses.REQUIREMENTS_ANALYSIS + "'")) {
    return 0;
  }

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

  CheckTableIsCurrent(db, 'hiring_requests', 'job_role_id');
  if (ColumnExists(db, 'hiring_requests', 'team')) {
    db.exec('ALTER TABLE hiring_requests DROP COLUMN team');
  }
  AddColumnIfMissing(db, 'hiring_requests', 'hiring_manager_id', 'INTEGER REFERENCES users(id)');
  AddColumnIfMissing(db, 'hiring_requests', 'closed_at', 'TEXT');
  db.exec('UPDATE hiring_requests SET hiring_manager_id = requested_by WHERE hiring_manager_id IS NULL;');
  db.exec("UPDATE hiring_requests SET closed_at = updated_at WHERE status IN ('FILLED', 'WITHDRAWN') AND closed_at IS NULL;");
  db.exec('CREATE INDEX IF NOT EXISTS idx_hiring_requests_hiring_manager ON hiring_requests(hiring_manager_id);');
  const removed = UpgradeStatusRule(db);
  AddColumnIfMissing(db, 'hiring_requests', 'panel_sizes', "TEXT NOT NULL DEFAULT '{}'");
  db.exec("CREATE TRIGGER IF NOT EXISTS trg_hiring_requests_closed_at AFTER UPDATE OF status ON hiring_requests WHEN NEW.status IN ('FILLED', 'WITHDRAWN') AND NEW.closed_at IS NULL BEGIN UPDATE hiring_requests SET closed_at = datetime('now') WHERE id = NEW.id; END;");
  return removed;
}

function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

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
    removedOnUpgrade,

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

    FindById(id) {
      return ConvertRowToObject(statements.findById.get(id));
    },

    ListAll() {
      return statements.listAll.all().map(ConvertRowToObject);
    },

    ListByOwner(userId) {
      return statements.listByOwner.all(userId).map(ConvertRowToObject);
    },

    ListByOwnerOrHiringManager(userId) {
      return statements.listByOwnerOrHiringManager.all(userId, userId).map(ConvertRowToObject);
    },

    ListOpenWithUnavailableManager() {
      return db.prepare('SELECT r.id AS vacancyId, r.job_title AS jobTitle, r.requested_by AS requestedBy, r.job_role_id AS jobRoleId, m.display_name AS managerName' +
        ' FROM hiring_requests r JOIN users m ON m.id = r.hiring_manager_id' +
        " WHERE r.status = 'VACANCY_OPEN' AND (m.is_active = 0 OR m.role <> 'PROJECT_LEADER')").all();
    },

    ListReplacementManagers(requestedBy, jobRoleId) {
      return db.prepare('SELECT id, display_name AS displayName FROM users WHERE is_active = 1' +
        " AND role = 'PROJECT_LEADER' AND (job_role_id = ? OR id = ?) ORDER BY display_name").all(jobRoleId, requestedBy);
    },

    ReplaceHiringManager(requestId, managerId, actorId, comment) {
      return RunInTransaction(db, () => {
        db.prepare('UPDATE hiring_requests SET hiring_manager_id = ? WHERE id = ?').run(managerId, requestId);
        db.prepare("INSERT INTO hiring_request_events (request_id, actor_id, event_type, from_status, to_status, comment) VALUES (?, ?, 'HIRING_MANAGER_CHANGED', 'VACANCY_OPEN', 'VACANCY_OPEN', ?)")
          .run(requestId, actorId, comment);
        return { ok: true };
      });
    },

    ListEvents(requestId) {
      return statements.listEvents.all(requestId).map(ConvertRowToObject);
    },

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

    MarkFilledInsideUnit({ id, actorId, comment, eventType }) {
      const info = statements.updateStatus.run(RequestStatuses.FILLED, RequestStatuses.FILLED, id, RequestStatuses.VACANCY_OPEN);
      if (Number(info.changes) === 0) return { ok: false, reason: 'changed' };
      statements.insertEvent.run(id, actorId, eventType, RequestStatuses.VACANCY_OPEN, RequestStatuses.FILLED, comment);
      return { ok: true };
    },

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
