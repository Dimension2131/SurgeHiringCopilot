'use strict';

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
const { CreateScreeningRejectionTemplateStore } = require('./ScreeningRejectionTemplateStore');
const { CreateQuestionPackStore } = require('./QuestionPackStore');
const { CreateInterviewSummaryStore } = require('./InterviewSummaryStore');
const { CreateProgressStore } = require('./ProgressStore');
const { CreateProgressQueueStateReader } = require('../progress/ProgressQueueStateReader');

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

  UpgradeUserRoleRule(db, roleList);

  const jobRoles = CreateJobRoleStore(db);

  AddColumnIfMissing(db, 'users', 'job_role_id', 'INTEGER REFERENCES job_roles(id)');
  AddColumnIfMissing(db, 'users', 'seniority', 'TEXT CHECK (seniority IN (' + ToSqlList(SeniorityLadder) + '))');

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
    verifySeedCandidate: db.prepare("UPDATE users SET email = COALESCE(email, ?), email_verified = 1 WHERE username = ? AND role = 'CANDIDATE'"),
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
    listHrRecruiters: db.prepare('SELECT id, display_name AS displayName FROM users WHERE role = ? AND is_active = 1 ORDER BY display_name'),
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

  function ConvertDatabaseRowToObject(row) {
    return row ? Object.assign({}, row) : undefined;
  }

  const interviewTemplates = CreateInterviewTemplateStore(db);
  const hiringRequests = CreateHiringRequestStore(db);
  const jobSchedule = CreateJobScheduleStore(db);
  const modelHealth = CreateModelHealthStore(db);
  const ai = CreateAIStore(db);
  const vacancies = CreateVacancyStore(db);
  const applications = CreateApplicationStore(db);
  const cvExtractions = CreateCvExtractionStore(db);
  const manualReviews = CreateManualReviewStore(db);
  const sessions = CreateSessionStorage(db);
  const holidays = CreateHolidayStore(db);
  const leave = CreateLeaveStore(db);
  const busyBlocks = CreateBusyBlockStore(db);
  const staffProfiles = CreateStaffProfileStore(db);
  const emailChanges = CreateEmailChangeStore(db);
  const interviewBookings = CreateInterviewBookingStore(db);
  const messages = CreateMessageStore(db);
  const calendarInvites = CreateCalendarInviteStore(db);
  const interviewScores = CreateInterviewScoreStore(db);
  const hiringDecisions = CreateHiringDecisionStore(db);
  const phaseCompletions = CreatePhaseCompletionStore(db);
  const outcomeMessages = CreateOutcomeMessageStore(db);
  const outcomeTemplates = CreateOutcomeTemplateStore(db);
  const screeningRejectionTemplate = CreateScreeningRejectionTemplateStore(db);
  const questionPacks = CreateQuestionPackStore(db);
  const interviewSummaries = CreateInterviewSummaryStore(db);
  const progress = CreateProgressStore(db);
  const progressQueueStateReader = CreateProgressQueueStateReader({ db, summaryStatusReader: interviewSummaries });

  return {
    db,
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
    screeningRejectionTemplate,
    questionPacks,
    interviewSummaries,
    progress,
    GetProgressBackingState: progressQueueStateReader.GetState,

    interviewers: {
      ListByJobRole(jobRoleId) {
        return statements.listInterviewersByJobRole.all(jobRoleId).map(ConvertDatabaseRowToObject);
      },

      // HR recruiters hold the HR chat. They have no job role or level, so the booking service gives them the level the candidate needs.
      ListHrRecruiters() {
        return statements.listHrRecruiters.all(Roles.HR_RECRUITER).map(ConvertDatabaseRowToObject);
      },
    },

    hiringManagers: {
      ListActive() {
        return statements.listProjectLeads.all(Roles.PROJECT_LEADER).map(ConvertDatabaseRowToObject);
      },

      FindActiveById(id, jobRoleId) {
        return ConvertDatabaseRowToObject(statements.findProjectLead.get(id, Roles.PROJECT_LEADER, jobRoleId));
      },
    },

    SetStaffProfile(username, jobRoleId, seniority) {
      return Number(statements.setStaffProfile.run(jobRoleId, seniority, username).changes) > 0;
    },

    FindByUsername(username) {
      return ConvertDatabaseRowToObject(statements.findByUsername.get(username));
    },

    FindActiveById(id) {
      return ConvertDatabaseRowToObject(statements.findActiveById.get(id));
    },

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

    RecordLogin(id) {
      statements.recordLogin.run(id);
    },

    SetVerificationToken(id, tokenHash, expiresAt) { statements.setVerification.run(tokenHash, expiresAt, id); },
    VerifyEmail(tokenHash, now) { return Number(statements.verifyEmail.run(tokenHash, now).changes) > 0; },
    FindVerification(tokenHash, now) { return ConvertDatabaseRowToObject(statements.findVerification.get(tokenHash, now)); },
    SetPasswordResetToken(id, tokenHash, expiresAt) { statements.setReset.run(tokenHash, expiresAt, id); },
    FindPasswordReset(tokenHash, now) { return ConvertDatabaseRowToObject(statements.findReset.get(tokenHash, now)); },
    CompletePasswordReset(id, tokenHash, now, passwordHash) { return Number(statements.consumeReset.run(passwordHash, id, tokenHash, now).changes) > 0; },
    FindActiveByEmail(email) { return ConvertDatabaseRowToObject(statements.findByEmail.get(email)); },

    SetRole(username, role) {
      if (!IsValidRole(role)) {
        throw new Error('Unknown role: ' + role);
      }
      return Number(statements.setRole.run(role, username).changes) > 0;
    },

    SetPassword(username, passwordHash, mustChange) {
      return Number(statements.setPassword.run(passwordHash, mustChange ? 1 : 0, username).changes) > 0;
    },

    SetNames(username, firstName, lastName, email) {
      statements.setNames.run(firstName, lastName, firstName + ' ' + lastName, email, username);
    },

    // Demo candidates skip the email step: they get an address (if none) and are marked verified.
    VerifySeedCandidate(username, email) {
      try {
        return Number(statements.verifySeedCandidate.run(email, username).changes) > 0;
      } catch (error) {
        if (/UNIQUE constraint failed/i.test(String(error.message))) return false;
        throw error;
      }
    },

    SetActive(username, isActive) {
      statements.setActive.run(isActive ? 1 : 0, username);
    },

    ListUsers() {
      return statements.list.all().map(ConvertDatabaseRowToObject);
    },

    Close() {
      db.close();
    },
  };
}

module.exports = { OpenDatabase };
