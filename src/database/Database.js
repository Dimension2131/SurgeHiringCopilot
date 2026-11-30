'use strict';

// The database queries for users live in this file (and the ones for job roles, interview templates and
// hiring requests in their own stores, next to it). Every value goes in as a bound parameter (the ?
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

// Opens the SQLite database (creating the file and the tables the first time) and returns an object with
// the few operations the rest of the app is allowed to use. Keeping all the SQL inside the database
// folder means no other file ever builds a query, so there is one folder to check for safety.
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

  // Job roles come first because staff profiles (below) and templates point at them.
  const jobRoles = CreateJobRoleStore(db);

  // A staff profile says which job role a person works in and how senior they are. It is what lets the app
  // find "an interviewer in the same job role, one level above the candidate". I add the two columns to the
  // existing users table instead of rebuilding it, because it holds everyone's accounts.
  AddColumnIfMissing(db, 'users', 'job_role_id', 'INTEGER REFERENCES job_roles(id)');
  AddColumnIfMissing(db, 'users', 'seniority', 'TEXT CHECK (seniority IN (' + ToSqlList(SeniorityLadder) + '))');

  // The queries are prepared once up front. The ? marks are filled in later with bound values.
  const statements = {
    findByUsername: db.prepare(
      'SELECT id, username, display_name AS displayName, password_hash AS passwordHash, role, is_active AS isActive,' +
      ' job_role_id AS jobRoleId, seniority FROM users WHERE username = ?'
    ),
    findActiveById: db.prepare(
      'SELECT id, username, display_name AS displayName, role FROM users WHERE id = ? AND is_active = 1'
    ),
    insert: db.prepare('INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'),
    recordLogin: db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?"),
    setRole: db.prepare('UPDATE users SET role = ? WHERE username = ?'),
    setPasswordHash: db.prepare('UPDATE users SET password_hash = ? WHERE username = ?'),
    setStaffProfile: db.prepare('UPDATE users SET job_role_id = ?, seniority = ? WHERE username = ?'),
    listInterviewersByJobRole: db.prepare(
      'SELECT id, display_name AS displayName, seniority FROM users' +
      " WHERE role = 'INTERVIEWER' AND is_active = 1 AND job_role_id = ? AND seniority IS NOT NULL ORDER BY display_name"
    ),
    list: db.prepare(
      'SELECT u.username, u.display_name AS displayName, u.role, jr.name AS jobRole, u.seniority,' +
      ' u.is_active AS isActive, u.created_at AS createdAt, u.last_login_at AS lastLoginAt' +
      ' FROM users u LEFT JOIN job_roles jr ON jr.id = u.job_role_id ORDER BY u.id'
    ),
  };

  // SQLite hands back special row objects. I copy each one into an ordinary object so the rest of the
  // app (and the tests) can work with it like any other value. An empty result stays undefined.
  function ConvertDatabaseRowToObject(row) {
    return row ? Object.assign({}, row) : undefined;
  }

  // The templates must exist before the hiring requests, because every request points at one.
  const interviewTemplates = CreateInterviewTemplateStore(db);
  const hiringRequests = CreateHiringRequestStore(db);

  return {
    // The job role, interview template and hiring request operations, kept in their own files but sharing
    // this same database connection.
    jobRoles,
    interviewTemplates,
    hiringRequests,

    // Operations on the people who interview candidates.
    interviewers: {
      // Lists the active interviewers who work in one job role, with their seniority. The interview rules
      // pick from this list. Interviewers with no profile yet are left out because they cannot be matched.
      ListByJobRole(jobRoleId) {
        return statements.listInterviewersByJobRole.all(jobRoleId).map(ConvertDatabaseRowToObject);
      },
    },

    // Sets a person's job role and seniority (their staff profile). Returns true if the person was found.
    SetStaffProfile(username, jobRoleId, seniority) {
      return Number(statements.setStaffProfile.run(jobRoleId, seniority, username).changes) > 0;
    },

    // Finds one person by username, including their password hash, for the sign-in check.
    // Returns undefined when there is no such user.
    FindByUsername(username) {
      return ConvertDatabaseRowToObject(statements.findByUsername.get(username));
    },

    // Finds one person by id, but only if their account is still active, and without the password hash.
    // I use this on every request to get the person's current role, so role changes and deactivated
    // accounts take effect straight away.
    FindActiveById(id) {
      return ConvertDatabaseRowToObject(statements.findActiveById.get(id));
    },

    // Adds a new user. It checks the role is a real one first, and it turns "that username already
    // exists" into a clean { ok: false, reason: 'taken' } answer instead of an error, because a taken
    // username is a normal situation on the sign-up form, not a crash.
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

    // Saves the time of a successful sign-in, so an administrator can see when someone last used the app.
    RecordLogin(id) {
      statements.recordLogin.run(id);
    },

    // Changes someone's role. Returns true if that user was found. This is how roles get swapped.
    SetRole(username, role) {
      if (!IsValidRole(role)) {
        throw new Error('Unknown role: ' + role);
      }
      return Number(statements.setRole.run(role, username).changes) > 0;
    },

    // Replaces someone's stored password hash, used when an administrator resets a password.
    // Returns true if that user was found.
    SetPasswordHash(username, passwordHash) {
      return Number(statements.setPasswordHash.run(passwordHash, username).changes) > 0;
    },

    // Lists every user (without password hashes), including their job role and seniority, for the admin tool.
    ListUsers() {
      return statements.list.all().map(ConvertDatabaseRowToObject);
    },

    // Closes the database cleanly when the app shuts down, so nothing is left half-written.
    Close() {
      db.close();
    },
  };
}

module.exports = { OpenDatabase };
