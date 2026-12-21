'use strict';

const { Brand } = require('../config/Brand');

const { HashPassword, VerifyPassword, VerifyAgainstDummy } = require('./PasswordHasher');
const crypto = require('node:crypto');
const { Roles } = require('../config/Roles');
const { DemoAccounts } = require('../config/DemoAccounts');
const { SeedRoster } = require('../config/SeedRoster');
const { FindMissingPasswordRequirements } = require('../util/InputValidation');

const SeedAccounts = [...DemoAccounts, ...SeedRoster];

function CreateAccountService(database, config, logger) {
  async function Authenticate(username, password) {
    const record = database.FindByUsername(username);
    if (!record || !record.isActive) {
      await VerifyAgainstDummy(password);
      return null;
    }
    const matches = await VerifyPassword(password, record.passwordHash);
    if (!matches) {
      return null;
    }
    database.RecordLogin(record.id);
    return { id: record.id, username: record.username, displayName: record.displayName, role: record.role, email: record.email, emailVerified: Boolean(record.emailVerified), authVersion: record.authVersion || 0 };
  }

  function FindActiveUser(id) {
    return database.FindActiveById(id);
  }

  async function CreateUserWithRole({ username, displayName, password, role }) {
    const passwordHash = await HashPassword(password);
    return database.CreateUser({ username, displayName, passwordHash, role });
  }

  async function RegisterCandidate({ username, displayName, password, email }) {
    const passwordHash = await HashPassword(password);
    const created = database.CreateUser({ username, displayName, passwordHash, role: Roles.CANDIDATE, email, emailVerified: false });
    return created.ok ? { ...created, id: database.FindByUsername(username).id } : created;
  }

  function CreateVerification(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + (config.verificationTokenMinutes || 60) * 60 * 1000).toISOString();
    database.SetVerificationToken(userId, crypto.createHash('sha256').update(token).digest('hex'), expiresAt);
    return token;
  }

  function VerifyCandidateEmail(token) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return false;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    return database.VerifyEmail(hash, new Date().toISOString());
  }

  function CreatePasswordReset(email) {
    const record = typeof email === 'string' ? database.FindActiveByEmail(email.trim().toLowerCase()) : null;
    if (!record) return null;
    const token = crypto.randomBytes(32).toString('base64url');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + (config.passwordResetMinutes || 30) * 60 * 1000).toISOString();
    database.SetPasswordResetToken(record.id, hash, expiresAt);
    return { token, email: record.email, username: record.username };
  }

  async function ResetPassword(token, nextPassword) {
    const InvalidLink = { ok: false, error: 'That reset link is invalid or has expired. Request a new one.' };
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return InvalidLink;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const record = database.FindPasswordReset(hash, new Date().toISOString());
    if (!record) return InvalidLink;
    const missing = FindMissingPasswordRequirements(nextPassword, record.username);
    if (missing.length > 0) return { ok: false, error: missing.join(' ') };
    const isChanged = database.CompletePasswordReset(record.id, hash, new Date().toISOString(), await HashPassword(nextPassword));
    return isChanged ? { ok: true } : InvalidLink;
  }

  function ResendVerification(user) {
    const record = database.FindByUsername(user.username);
    if (!record || record.role !== Roles.CANDIDATE || record.emailVerified) return null;
    return { token: CreateVerification(record.id), email: record.email };
  }

  async function SeedDemoAccounts() {
    let created = 0;
    for (const account of SeedAccounts) {
      if (database.FindByUsername(account.username)) {
        continue;
      }
      const result = await CreateUserWithRole({
        username: account.username,
        displayName: account.displayName,
        password: config.demoSharedPassword,
        role: account.role,
      });
      if (result.ok) {
        created += 1;
      }
    }
    if (created > 0) {
      logger.LogInfo('Created ' + created + ' demo account(s).');
    }
    GiveDemoAccountsTheirProfiles();
    GiveSeedAccountsTheirNames();
    GiveDemoCandidatesVerifiedEmail();
  }

  function GiveDemoCandidatesVerifiedEmail() {
    for (const account of SeedAccounts) {
      if (account.role !== Roles.CANDIDATE) continue;
      const saved = database.FindByUsername(account.username);
      if (saved && (!saved.emailVerified || !saved.email)) {
        database.VerifySeedCandidate(account.username, account.username + '@' + Brand.domain);
      }
    }
  }

  function GiveSeedAccountsTheirNames() {
    for (const account of SeedAccounts) {
      const saved = database.FindByUsername(account.username);
      if (account.firstName && saved && !saved.firstName) {
        database.SetNames(account.username, account.firstName, account.lastName, account.username + '@' + Brand.domain);
      }
    }
  }

  async function ChangePassword(user, current, next) {
    const record = database.FindByUsername(user.username);
    if (typeof current !== 'string' || current.length > 128 || !(await VerifyPassword(current, record.passwordHash))) {
      return { ok: false, error: 'Your current password is not correct.' };
    }
    const missing = FindMissingPasswordRequirements(next, user.username);
    if (missing.length > 0 || next === current) {
      return { ok: false, error: missing.join(' ') || 'Pick a password different from the current one.' };
    }
    database.SetPassword(user.username, await HashPassword(next), false);
    return { ok: true };
  }

  function GiveDemoAccountsTheirProfiles() {
    for (const account of SeedAccounts) {
      if (!account.jobRoleName) {
        continue;
      }
      const saved = database.FindByUsername(account.username);
      const jobRole = database.jobRoles.FindByName(account.jobRoleName);
      if (saved && jobRole && !saved.jobRoleId && !saved.seniority) {
        database.SetStaffProfile(account.username, jobRole.id, account.seniority);
      }
    }
  }

  return { Authenticate, FindActiveUser, CreateUserWithRole, RegisterCandidate, CreateVerification, VerifyCandidateEmail, CreatePasswordReset, ResetPassword, ResendVerification, SeedDemoAccounts, ChangePassword };
}

module.exports = { CreateAccountService };
