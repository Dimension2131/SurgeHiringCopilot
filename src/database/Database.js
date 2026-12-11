'use strict';

// I keep the database queries for users in this file (the ones for job roles, interview templates and job
// requisitions are in their own stores next to it). Every value goes in as a bound parameter (the ?
// placeholders). User input is never joined into the SQL text, which is what stops SQL injection.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { Roles, IsValidRole } = require('../config/Roles');
const { SeniorityLadder } = require('../config/RequestWorkflow');
const { ToSqlList, AddColumnIfMissing } = require('./SchemaHelpers');
const { CreateJobRoleStore } = require('./JobRoleStore');
const { CreateInterviewTemplateStore } = require('./InterviewTemplateStore');
const { CreateHiringRequestStore } = require('./HiringRequestStore');

// I open the SQLite database (creating the file and the tables the first time) and return an object with
// the few operations the rest of the app is allowed to use. Keeping all the SQL inside the database folder
// means no other file ever builds a query, so there is one folder to check for safety.
function OpenDatabase(filePath) {
  if (filePath !== ':memory:') {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }
  const db = new DatabaseSync(filePath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (filePath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  // The role list comes from my own constants, never from a request, so it is safe to build into the SQL.
  const roleList = Object.values(Roles).map((role) => "'" + role + "'").join(', ');
  db.exec(
    'CREATE TABLE IF NOT EXISTS users (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' username TEXT NOT NULL UNIQUE COLLATE NOCASE,' +
    ' display_name TEXT NOT NULL,' +
    ' password_hash TEXT NOT NULL,' +
    ' role TEXT NOT NULL CHECK (role IN (' + roleList + ')),' +
    ' is_active INTEGER NOT NULL DEFAULT 1,' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    ' last_login_at TEXT' +
    ');'
  );

  // I create job roles first because staff profiles (below) and interview templates point at them.
  const jobRoles = CreateJobRoleStore(db);

  // A staff profile says which job role a person works in and how senior they are. It is what lets the app
  // find "an interviewer in the same job role, one level above the candidate". I add the two columns to the
  // existing users table instead of rebuilding it, because it holds everyone's accounts.
  AddColumnIfMissing(db, 'users', 'job_role_id', 'INTEGER REFERENCES job_roles(id)');
  AddColumnIfMissing(db, 'users', 'seniority', 'TEXT CHECK (seniority IN (' + ToSqlList(SeniorityLadder) + '))');

  // I add names and emails for staff, and a flag that forces a password change after a temporary one.
  AddColumnIfMissing(db, 'users', 'first_name', 'TEXT');
  AddColumnIfMissing(db, 'users', 'last_name', 'TEXT');
  AddColumnIfMissing(db, 'users', 'email', 'TEXT');
  AddColumnIfMissing(db, 'users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');

  // I prepare the queries once up front. The ? marks are filled in later with bound values.
  const statements = {
    findByUsername: db.prepare(
      'SELECT id, username, display_name AS displayName, password_hash AS passwordHash, role, is_active AS isActive,' +
      ' job_role_id AS jobRoleId, seniority, first_name AS firstName FROM users WHERE username = ?'
    ),
    findActiveById: db.prepare(
      'SELECT id, username, display_name AS displayName, role, must_change_password AS mustChangePassword, email FROM users WHERE id = ? AND is_active = 1'
    ),
    insert: db.prepare('INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'),
    recordLogin: db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?"),
    setRole: db.prepare('UPDATE users SET role = ? WHERE username = ?'),
    setPassword: db.prepare('UPDATE users SET password_hash = ?, must_change_password = ? WHERE username = ?'),
    setNames: db.prepare('UPDATE users SET first_name = ?, last_name = ?, display_name = ?, email = ? WHERE username = ?'),
    setActive: db.prepare('UPDATE users SET is_active = ? WHERE username = ?'),
    setStaffProfile: db.prepare('UPDATE users SET job_role_id = ?, seniority = ? WHERE username = ?'),
    listActiveByRole: db.prepare('SELECT id, display_name AS displayName FROM users WHERE role = ? AND is_active = 1 ORDER BY display_name'),
    findActiveByRole: db.prepare('SELECT id, display_name AS displayName FROM users WHERE id = ? AND role = ? AND is_active = 1'),
    listInterviewersByJobRole: db.prepare(
      'SELECT id, display_name AS displayName, seniority FROM users' +
      " WHERE role = 'INTERVIEWER' AND is_active = 1 AND job_role_id = ? AND seniority IS NOT NULL ORDER BY display_name"
    ),
    list: db.prepare(
      'SELECT u.username, u.display_name AS displayName, u.email, u.role, jr.name AS jobRole, u.seniority,' +
      ' u.must_change_password AS mustChangePassword, u.first_name AS firstName, u.last_name AS lastName, u.job_role_id AS jobRoleId,' +
      ' u.is_active AS isActive, u.created_at AS createdAt, u.last_login_at AS lastLoginAt' +
      ' FROM users u LEFT JOIN job_roles jr ON jr.id = u.job_role_id ORDER BY u.id'
    ),
  };

  // SQLite hands back special row objects. I copy each one into an ordinary object so the rest of the
  // app (and the tests) can work with it like any other value. An empty result stays undefined.
  function ConvertDatabaseRowToObject(row) {
    return row ? Object.assign({}, row) : undefined;
  }

  // I create the templates before the job requisitions, because every requisition points at one.
  const interviewTemplates = CreateInterviewTemplateStore(db);
  const hiringRequests = CreateHiringRequestStore(db);

  return {
    // These are the job role, interview template and job requisition operations. I keep them in their own
    // files, but they share this same database connection.
    jobRoles,
    interviewTemplates,
    hiringRequests,

    // These are the operations on the people who interview candidates.
    interviewers: {
      // I list the active interviewers who work in one job role, with their seniority. The interview rules pick
      // from this list. Interviewers with no profile yet are left out because they cannot be matched.
      ListByJobRole(jobRoleId) {
        return statements.listInterviewersByJobRole.all(jobRoleId).map(ConvertDatabaseRowToObject);
      },
    },

    // These are the operations on the people a Project Leader can name as hiring manager for a requisition.
    hiringManagers: {
      // I list the active hiring managers, for the dropdown on the job requisition form.
      ListActive() {
        return statements.listActiveByRole.all(Roles.HIRING_MANAGER).map(ConvertDatabaseRowToObject);
      },

      // I find one hiring manager by id, but only if they still have that role and are active. I use it to make
      // sure a requisition can only be assigned to a real, current hiring manager.
      FindActiveById(id) {
        return ConvertDatabaseRowToObject(statements.findActiveByRole.get(id, Roles.HIRING_MANAGER));
      },
    },

    // I set a person's job role and seniority (their staff profile). I return true if the person was found.
    SetStaffProfile(username, jobRoleId, seniority) {
      return Number(statements.setStaffProfile.run(jobRoleId, seniority, username).changes) > 0;
    },

    // I find one person by username, including their password hash, for the sign-in check. I return
    // undefined when there is no such user.
    FindByUsername(username) {
      return ConvertDatabaseRowToObject(statements.findByUsername.get(username));
    },

    // I find one person by id, but only if their account is still active, and without the password hash. I
    // use this on every request to get the person's current role, so role changes and deactivated accounts take
    // effect straight away.
    FindActiveById(id) {
      return ConvertDatabaseRowToObject(statements.findActiveById.get(id));
    },

    // I add a new user. I check the role is a real one first, and I turn "that username already exists" into a
    // clean { ok: false, reason: 'taken' } answer instead of an error, because a taken username is a normal
    // situation on the sign-up form, not a crash.
    CreateUser({ username, displayName, passwordHash, role }) {
      if (!IsValidRole(role)) {
        throw new Error('Unknown role: ' + role);
      }
      try {
        statements.insert.run(username, displayName, passwordHash, role);
        return { ok: true };
      } catch (error) {
        if (/UNIQUE constraint failed/i.test(String(error.message))) {
          return { ok: false, reason: 'taken' };
        }
        throw error;
      }
    },

    // I save the time of a successful sign-in, so an administrator can see when someone last used the app.
    RecordLogin(id) {
      statements.recordLogin.run(id);
    },

    // I change someone's role. I return true if that user was found. The accounts page and the command-line
    // tool both use this.
    SetRole(username, role) {
      if (!IsValidRole(role)) {
        throw new Error('Unknown role: ' + role);
      }
      return Number(statements.setRole.run(role, username).changes) > 0;
    },

    // I save a new password hash, and whether the person must change it at their next sign-in.
    SetPassword(username, passwordHash, mustChange) {
      return Number(statements.setPassword.run(passwordHash, mustChange ? 1 : 0, username).changes) > 0;
    },

    // I save a staff member's names and email, and keep the shown name in step with them.
    SetNames(username, firstName, lastName, email) {
      statements.setNames.run(firstName, lastName, firstName + ' ' + lastName, email, username);
    },

    // I switch an account on or off.
    SetActive(username, isActive) {
      statements.setActive.run(isActive ? 1 : 0, username);
    },

    // I list every user (without password hashes), including their job role and seniority, for the accounts
    // page and the command-line tool.
    ListUsers() {
      return statements.list.all().map(ConvertDatabaseRowToObject);
    },

    // I close the database cleanly when the app shuts down, so nothing is left half-written.
    Close() {
      db.close();
    },
  };
}

module.exports = { OpenDatabase };
