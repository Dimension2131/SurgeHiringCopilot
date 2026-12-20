'use strict';

// I keep the database queries for users in this file (the ones for job roles, interview templates and job
// requisitions are in their own stores next to it). Every value goes in as a bound parameter (the ?
// placeholders). User input is never joined into the SQL text, which is what stops SQL injection.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { RunInTransaction } = require('./Transactions');
const { InterviewingRoles } = require('../config/InterviewPermissions');
const { Roles, IsValidRole } = require('../config/Roles');
const { SeniorityLadder } = require('../config/RequestWorkflow');
const { ToSqlList, AddColumnIfMissing } = require('./SchemaHelpers');
const { CreateJobRoleStore } = require('./JobRoleStore');
const { CreateInterviewTemplateStore } = require('./InterviewTemplateStore');
const { CreateHiringRequestStore } = require('./HiringRequestStore');
const { CreateJobScheduleStore } = require('./JobSchedule');
const { CreateModelHealthStore } = require('./ModelHealthStore');
const { CreateAIStore } = require('./AIStore');
const { CreateVacancyStore } = require('./VacancyStore');
const { CreateApplicationStore } = require('./ApplicationStore');
const { CreateCvExtractionStore } = require('./CvExtractionStore');
const { CreateManualReviewStore } = require('./ManualReviewStore');
const { CreateSessionStorage } = require('./SessionStorage');
const { CreateHolidayStore } = require('./HolidayStore');
const { CreateLeaveStore } = require('./LeaveStore');
const { CreateBusyBlockStore } = require('./BusyBlockStore');
const { CreateStaffProfileStore } = require('./StaffProfileStore');
const { CreateEmailChangeStore } = require('./EmailChangeStore');
const { CreateInterviewBookingStore } = require('./InterviewBookingStore');
const { CreateMessageStore } = require('./MessageStore');
const { CreateCalendarInviteStore } = require('./CalendarInviteStore');
const { CreateInterviewScoreStore } = require('./InterviewScoreStore');
const { CreateHiringDecisionStore } = require('./HiringDecisionStore');
const { CreatePhaseCompletionStore } = require('./PhaseCompletionStore');
const { CreateOutcomeMessageStore } = require('./OutcomeMessageStore');
const { CreateOutcomeTemplateStore } = require('./OutcomeTemplateStore');
const { CreateQuestionPackStore } = require('./QuestionPackStore');
const { CreateInterviewSummaryStore } = require('./InterviewSummaryStore');
const { CreateProgressStore } = require('./ProgressStore');
const { CreateProgressQueueStateReader } = require('../progress/ProgressQueueStateReader');

// I open the SQLite database (creating the file and the tables the first time) and return an object with
// the few operations the rest of the app is allowed to use. Keeping all the SQL inside the database folder
// means no other file ever builds a query, so there is one folder to check for safety.
// SQLite cannot change a CHECK in place, so I copy the users table into a new one with the current role list.
// Foreign keys are off while I swap them, and I check them before I commit.
function UpgradeUserRoleRule(db, roleList) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  const rule = /CHECK \(role IN \(([^)]*)\)\)/.exec(table.sql);
  if (!rule || rule[1] === roleList) return;
  const indexes = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'users' AND sql IS NOT NULL").all();
  const createCopy = table.sql.replace(rule[0], 'CHECK (role IN (' + roleList + '))').replace(/^CREATE TABLE "?users"?/, 'CREATE TABLE users_upgraded');
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    RunInTransaction(db, () => {
      db.exec(createCopy);
      // The removed roles become EMPLOYEE. I switch old hiring managers off, so they gain no new rights.
      const columns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
      const values = columns.map((name) => {
        if (name === 'role') return "CASE WHEN role IN ('INTERVIEWER', 'HIRING_MANAGER') THEN 'EMPLOYEE' ELSE role END";
        if (name === 'is_active') return "CASE WHEN role = 'HIRING_MANAGER' THEN 0 ELSE is_active END";
        return name;
      });
      db.exec('INSERT INTO users_upgraded (' + columns.join(', ') + ') SELECT ' + values.join(', ') + ' FROM users;');
      db.exec('DROP TABLE users;');
      db.exec('ALTER TABLE users_upgraded RENAME TO users;');
      indexes.forEach((index) => db.exec(index.sql));
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('The users table upgrade broke a reference.');
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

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

  // An older database has a shorter role list in its CHECK, so I rebuild that rule before anything else.
  UpgradeUserRoleRule(db, roleList);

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
  AddColumnIfMissing(db, 'users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
  AddColumnIfMissing(db, 'users', 'verification_token_hash', 'TEXT');
  AddColumnIfMissing(db, 'users', 'verification_expires_at', 'TEXT');
  AddColumnIfMissing(db, 'users', 'password_reset_token_hash', 'TEXT');
  AddColumnIfMissing(db, 'users', 'password_reset_expires_at', 'TEXT');
  AddColumnIfMissing(db, 'users', 'auth_version', 'INTEGER NOT NULL DEFAULT 0');

  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(email COLLATE NOCASE) WHERE email IS NOT NULL AND email <> '';");

  // I prepare the queries once up front. The ? marks are filled in later with bound values.
  const statements = {
    findByUsername: db.prepare(
      'SELECT id, username, display_name AS displayName, password_hash AS passwordHash, role, is_active AS isActive,' +
      ' job_role_id AS jobRoleId, seniority, first_name AS firstName, email, email_verified AS emailVerified, auth_version AS authVersion FROM users WHERE username = ?'
    ),
    findActiveById: db.prepare(
      'SELECT id, username, display_name AS displayName, role, must_change_password AS mustChangePassword, email, email_verified AS emailVerified, auth_version AS authVersion FROM users WHERE id = ? AND is_active = 1'
    ),
    insert: db.prepare('INSERT INTO users (username, display_name, password_hash, role, email, email_verified) VALUES (?, ?, ?, ?, ?, ?)'),
    recordLogin: db.prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"),
    setRole: db.prepare('UPDATE users SET role = ? WHERE username = ?'),
    setPassword: db.prepare('UPDATE users SET password_hash = ?, must_change_password = ?, auth_version = auth_version + 1 WHERE username = ?'),
    setNames: db.prepare('UPDATE users SET first_name = ?, last_name = ?, display_name = ?, email = ? WHERE username = ?'),
    setActive: db.prepare('UPDATE users SET is_active = ? WHERE username = ?'),
    setStaffProfile: db.prepare('UPDATE users SET job_role_id = ?, seniority = ? WHERE username = ?'),
    setVerification: db.prepare('UPDATE users SET verification_token_hash = ?, verification_expires_at = ? WHERE id = ?'),
    verifyEmail: db.prepare("UPDATE users SET email_verified = 1, verification_token_hash = NULL, verification_expires_at = NULL WHERE verification_token_hash = ? AND verification_expires_at > ? AND role = 'CANDIDATE' AND is_active = 1"),
    findVerification: db.prepare('SELECT id, email, username FROM users WHERE verification_token_hash = ? AND verification_expires_at > ? AND is_active = 1'),
    setReset: db.prepare('UPDATE users SET password_reset_token_hash = ?, password_reset_expires_at = ? WHERE id = ?'),
    findReset: db.prepare('SELECT id, username, password_hash AS passwordHash FROM users WHERE password_reset_token_hash = ? AND password_reset_expires_at > ? AND is_active = 1'),
    consumeReset: db.prepare('UPDATE users SET password_hash = ?, password_reset_token_hash = NULL, password_reset_expires_at = NULL, verification_token_hash = NULL, verification_expires_at = NULL, auth_version = auth_version + 1, must_change_password = 0 WHERE id = ? AND password_reset_token_hash = ? AND password_reset_expires_at > ? AND is_active = 1'),
    findByEmail: db.prepare('SELECT id, username, email FROM users WHERE email = ? COLLATE NOCASE AND is_active = 1'),
    listProjectLeads: db.prepare('SELECT id, display_name AS displayName, job_role_id AS jobRoleId FROM users WHERE role = ? AND is_active = 1 ORDER BY display_name'),
    findProjectLead: db.prepare('SELECT id, display_name AS displayName FROM users WHERE id = ? AND role = ? AND is_active = 1 AND job_role_id = ?'),
    listInterviewersByJobRole: db.prepare(
      'SELECT id, display_name AS displayName, seniority FROM users' +
      " WHERE role IN (" + ToSqlList(InterviewingRoles) + ") AND is_active = 1 AND job_role_id = ? AND seniority IS NOT NULL ORDER BY display_name"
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
  // The shared retry schedule and model-health tables must exist before any queue store prepares its claim query.
  const jobSchedule = CreateJobScheduleStore(db);
  const modelHealth = CreateModelHealthStore(db);
  const ai = CreateAIStore(db);
  const vacancies = CreateVacancyStore(db);
  const applications = CreateApplicationStore(db);
  // CV extraction state points at applications, so it is created straight after them.
  const cvExtractions = CreateCvExtractionStore(db);
  const manualReviews = CreateManualReviewStore(db);
  const sessions = CreateSessionStorage(db);
  const holidays = CreateHolidayStore(db);
  const leave = CreateLeaveStore(db);
  const busyBlocks = CreateBusyBlockStore(db);
  // Profiles point at users and are read together with job roles.
  const staffProfiles = CreateStaffProfileStore(db);
  // Waiting email changes point at users, so the users columns must exist first.
  const emailChanges = CreateEmailChangeStore(db);
  // Bookings point at applications and users, so I create them after both.
  const interviewBookings = CreateInterviewBookingStore(db);
  const messages = CreateMessageStore(db);
  const calendarInvites = CreateCalendarInviteStore(db);
  // Scores point at bookings and at rubric rows, so I create them after both.
  const interviewScores = CreateInterviewScoreStore(db);
  // Decisions point at applications and users, so I create them after both.
  const hiringDecisions = CreateHiringDecisionStore(db);
  // Completed phases point at applications and users, so I create them after both.
  const phaseCompletions = CreatePhaseCompletionStore(db);
  // Outcome messages read the decisions table, so I create them straight after it.
  const outcomeMessages = CreateOutcomeMessageStore(db);
  // Outcome message templates only point at users, so they can be created right after the outcome messages.
  const outcomeTemplates = CreateOutcomeTemplateStore(db);
  // Question packs read applications, requisitions and bookings, so I create them after all three.
  const questionPacks = CreateQuestionPackStore(db);
  // Interview summaries read applications, requisitions, bookings and template phases, so I create them after all of those.
  const interviewSummaries = CreateInterviewSummaryStore(db);
  const progress = CreateProgressStore(db);
  const progressQueueStateReader = CreateProgressQueueStateReader({ db, summaryStatusReader: interviewSummaries });

  return {
    // These are the job role, interview template and job requisition operations. I keep them in their own
    // files, but they share this same database connection.
    jobRoles,
    interviewTemplates,
    hiringRequests,
    jobSchedule,
    modelHealth,
    ai,
    vacancies,
    applications,
    cvExtractions,
    manualReviews,
    sessions,
    holidays,
    leave,
    busyBlocks,
    staffProfiles,
    emailChanges,
    interviewBookings,
    calendarInvites,
    messages,
    interviewScores,
    hiringDecisions,
    phaseCompletions,
    outcomeMessages,
    outcomeTemplates,
    questionPacks,
    interviewSummaries,
    progress,
    GetProgressBackingState: progressQueueStateReader.GetState,

    // These are the operations on the people who interview candidates.
    interviewers: {
      // I list the active interviewers who work in one job role, with their seniority. The interview rules pick
      // from this list. Interviewers with no profile yet are left out because they cannot be matched.
      ListByJobRole(jobRoleId) {
        return statements.listInterviewersByJobRole.all(jobRoleId).map(ConvertDatabaseRowToObject);
      },
    },

    // These are the operations on the Project Leaders who can be the hiring manager of a requisition.
    hiringManagers: {
      // I list the active Project Leaders with their job role, for the dropdown on the job requisition form.
      ListActive() {
        return statements.listProjectLeads.all(Roles.PROJECT_LEADER).map(ConvertDatabaseRowToObject);
      },

      // I find one Project Leader by id, but only if they are active and belong to the requisition's job role.
      FindActiveById(id, jobRoleId) {
        return ConvertDatabaseRowToObject(statements.findProjectLead.get(id, Roles.PROJECT_LEADER, jobRoleId));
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
    CreateUser({ username, displayName, passwordHash, role, email = null, emailVerified = false }) {
      if (!IsValidRole(role)) {
        throw new Error('Unknown role: ' + role);
      }
      try {
        const result = statements.insert.run(username, displayName, passwordHash, role, email, emailVerified ? 1 : 0);
        return { ok: true };
      } catch (error) {
        if (/UNIQUE constraint failed/i.test(String(error.message))) {
          return { ok: false, reason: /users.email/i.test(String(error.message)) ? 'email_taken' : 'taken' };
        }
        throw error;
      }
    },

    // I save the time of a successful sign-in, so an administrator can see when someone last used the app.
    RecordLogin(id) {
      statements.recordLogin.run(id);
    },

    // I save and consume verification and reset tokens only by their hashes, never by the raw links.
    SetVerificationToken(id, tokenHash, expiresAt) { statements.setVerification.run(tokenHash, expiresAt, id); },
    VerifyEmail(tokenHash, now) { return Number(statements.verifyEmail.run(tokenHash, now).changes) > 0; },
    FindVerification(tokenHash, now) { return ConvertDatabaseRowToObject(statements.findVerification.get(tokenHash, now)); },
    SetPasswordResetToken(id, tokenHash, expiresAt) { statements.setReset.run(tokenHash, expiresAt, id); },
    FindPasswordReset(tokenHash, now) { return ConvertDatabaseRowToObject(statements.findReset.get(tokenHash, now)); },
    CompletePasswordReset(id, tokenHash, now, passwordHash) { return Number(statements.consumeReset.run(passwordHash, id, tokenHash, now).changes) > 0; },
    FindActiveByEmail(email) { return ConvertDatabaseRowToObject(statements.findByEmail.get(email)); },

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
