'use strict';

// The SQL for job roles (Software Engineering, Design and so on). A job role is never deleted, only hidden,
// because requests, templates and staff profiles point at it and must keep working. Every value goes in
// through a bound ? parameter, like the other stores.
const { DefaultJobRoles } = require('../config/DefaultJobRoles');

// Creates the job_roles table the first time the app runs. Names are unique ignoring capital letters, so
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

// Creates the table, adds the starter job roles on the very first start (only when there are none), and
// returns the operations the app needs. After that the list belongs to the people using the app: adding a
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
    // Lists the job roles people can choose from (the ones that are not hidden), in the order they were added.
    ListActive() {
      return statements.listActive.all().map(ConvertRowToObject);
    },

    // Lists every job role including hidden ones, for the page where job roles are managed.
    ListAll() {
      return statements.listAll.all().map(ConvertRowToObject);
    },

    // Finds a job role by id, but only if it is not hidden. I use it to make sure a hiring request is saved
    // with a job role that really exists and is still on offer.
    FindActiveById(id) {
      return ConvertRowToObject(statements.findActiveById.get(id));
    },

    // Finds a job role by its exact name (capital letters ignored). The admin tool uses it to set a person's
    // job role by typing its name.
    FindByName(name) {
      return ConvertRowToObject(statements.findByName.get(name));
    },

    // Adds a new job role at the end of the list. A name that already exists (in any letters) comes back as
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

    // Hides or shows a job role. Hiding removes it from the dropdowns without breaking requests or staff that
    // already use it. Returns true if the job role was found.
    SetActive(id, isActive) {
      return Number(statements.setActive.run(isActive ? 1 : 0, id).changes) > 0;
    },
  };
}

module.exports = { CreateJobRoleStore };
