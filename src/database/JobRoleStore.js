'use strict';

// I keep the SQL for job roles (Software Engineering, UI/UX Design and so on) here. A job role is never
// deleted, only hidden, because requisitions, templates and staff profiles point at it and must keep working.
// Every value goes in through a bound ? parameter, like the other stores.
const { DefaultJobRoles } = require('../config/DefaultJobRoles');

// I create the job_roles table the first time the app runs. Names are unique ignoring capital letters, so
// "design" and "Design" cannot both exist.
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

// SQLite returns special row objects; I copy each into an ordinary object (empty results stay undefined).
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// I create the table, add the starter job roles on the very first start (only when there are none), and
// return the operations the app needs. After that the list belongs to the people using the app: adding a
// job role never touches the starter list in the code.
function CreateJobRoleStore(db) {
  CreateJobRoleTable(db);

  const statements = {
    count: db.prepare('SELECT COUNT(*) AS total FROM job_roles'),
    insert: db.prepare('INSERT INTO job_roles (name, sort_order) VALUES (?, ?)'),
    nextSortOrder: db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM job_roles'),
    listActive: db.prepare('SELECT id, name, is_active AS isActive FROM job_roles WHERE is_active = 1 ORDER BY sort_order, id'),
    listAll: db.prepare('SELECT id, name, is_active AS isActive FROM job_roles ORDER BY sort_order, id'),
    findActiveById: db.prepare('SELECT id, name, is_active AS isActive FROM job_roles WHERE id = ? AND is_active = 1'),
    findByName: db.prepare('SELECT id, name, is_active AS isActive FROM job_roles WHERE name = ?'),
    setActive: db.prepare('UPDATE job_roles SET is_active = ? WHERE id = ?'),
  };

  if (Number(statements.count.get().total) === 0) {
    DefaultJobRoles.forEach((name, index) => statements.insert.run(name, index + 1));
  }

  return {
    // I list the job roles people can choose from (the ones that are not hidden), in the order they were added.
    ListActive() {
      return statements.listActive.all().map(ConvertRowToObject);
    },

    // I list every job role including hidden ones, for the page where job roles are managed.
    ListAll() {
      return statements.listAll.all().map(ConvertRowToObject);
    },

    // I find a job role by id, but only if it is not hidden. I use it to make sure a job requisition is saved
    // with a job role that really exists and is still on offer.
    FindActiveById(id) {
      return ConvertRowToObject(statements.findActiveById.get(id));
    },

    // I find a job role by its exact name (capital letters ignored). The command-line tool and the demo
    // accounts use it to set a person's job role from its name.
    FindByName(name) {
      return ConvertRowToObject(statements.findByName.get(name));
    },

    // I add a new job role at the end of the list. A name that already exists (in any letters) comes back as
    // { ok: false, reason: 'taken' } instead of an error, because trying to add a duplicate is a normal mistake.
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

    // I hide or show a job role. Hiding removes it from the dropdowns without breaking requisitions or staff
    // that already use it. I return true if the job role was found.
    SetActive(id, isActive) {
      return Number(statements.setActive.run(isActive ? 1 : 0, id).changes) > 0;
    },
  };
}

module.exports = { CreateJobRoleStore };
