'use strict';

const { DefaultJobRoles } = require('../config/DefaultJobRoles');

function CreateJobRoleTable(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS job_roles (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' name TEXT NOT NULL UNIQUE COLLATE NOCASE,' +
    ' sort_order INTEGER NOT NULL DEFAULT 0,' +
    ' is_active INTEGER NOT NULL DEFAULT 1' +
    ');'
  );
}

function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

function CreateJobRoleStore(db) {
  CreateJobRoleTable(db);

  const statements = {
    insert: db.prepare('INSERT INTO job_roles (name, sort_order) VALUES (?, ?)'),
    nextSortOrder: db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM job_roles'),
    listActive: db.prepare('SELECT id, name, is_active AS isActive FROM job_roles WHERE is_active = 1 ORDER BY sort_order, id'),
    listAll: db.prepare('SELECT id, name, is_active AS isActive FROM job_roles ORDER BY sort_order, id'),
    findActiveById: db.prepare('SELECT id, name, is_active AS isActive FROM job_roles WHERE id = ? AND is_active = 1'),
    findByName: db.prepare('SELECT id, name, is_active AS isActive FROM job_roles WHERE name = ?'),
    setActive: db.prepare('UPDATE job_roles SET is_active = ? WHERE id = ?'),
  };

  DefaultJobRoles.forEach((name) => {
    if (!statements.findByName.get(name)) {
      statements.insert.run(name, Number(statements.nextSortOrder.get().next));
    }
  });

  return {
    ListActive() {
      return statements.listActive.all().map(ConvertRowToObject);
    },

    ListAll() {
      return statements.listAll.all().map(ConvertRowToObject);
    },

    FindActiveById(id) {
      return ConvertRowToObject(statements.findActiveById.get(id));
    },

    FindByName(name) {
      return ConvertRowToObject(statements.findByName.get(name));
    },

    Add(name) {
      try {
        const info = statements.insert.run(name, Number(statements.nextSortOrder.get().next));
        return { ok: true, id: Number(info.lastInsertRowid) };
      } catch (error) {
        if (/UNIQUE constraint failed/i.test(String(error.message))) {
          return { ok: false, reason: 'taken' };
        }
        throw error;
      }
    },

    SetActive(id, isActive) {
      return Number(statements.setActive.run(isActive ? 1 : 0, id).changes) > 0;
    },
  };
}

module.exports = { CreateJobRoleStore };
