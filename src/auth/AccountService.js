'use strict';

const { Brand } = require('../config/Brand');

const { HashPassword, VerifyPassword, VerifyAgainstDummy } = require('./PasswordHasher');
const crypto = require('node:crypto');
const { Roles } = require('../config/Roles');
const { DemoAccounts } = require('../config/DemoAccounts');
const { SeedRoster } = require('../config/SeedRoster');
const { FindMissingPasswordRequirements } = require('../util/InputValidation');

const SeedAccounts = [...DemoAccounts, ...SeedRoster];

// I bundle the account rules (checking a sign-in, creating accounts) into one object. The web routes call
// this and know nothing about SQL or hashing, which keeps each file focused on one job and means I could
// swap the database later without touching the routes.
function CreateAccountService(database, config, logger) {
  // I check a username and password. I return the person's details if they are right, or null if they are
  // not. A missing or deactivated account still goes through the slow dummy check, so a wrong username and a
  // wrong password look and feel identical from outside.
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

  // I look up a person by id, only if they are still active. The app calls this on every request so their
  // current role is always what the database says.
  function FindActiveUser(id) {
    return database.FindActiveById(id);
  }

  // I create an account with whatever role is given: I hash the password first, then save the user. I use it
  // for the demo accounts and in my tests. The public sign-up never calls it directly.
  async function CreateUserWithRole({ username, displayName, password, role }) {
    const passwordHash = await HashPassword(password);
    return database.CreateUser({ username, displayName, passwordHash, role });
  }

  // I create a candidate account for the public sign-up page. The role is fixed to CANDIDATE here in the
  // code, not read from the request, so nobody can sign themselves up as staff.
  async function RegisterCandidate({ username, displayName, password, email }) {
    const passwordHash = await HashPassword(password);
    const created = database.CreateUser({ username, displayName, passwordHash, role: Roles.CANDIDATE, email, emailVerified: false });
    return created.ok ? { ...created, id: database.FindByUsername(username).id } : created;
  }

  // I create an unpredictable verification link, save only its SHA-256 hash and give the raw token to the mailer.
  function CreateVerification(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + (config.verificationTokenMinutes || 60) * 60 * 1000).toISOString();
    database.SetVerificationToken(userId, crypto.createHash('sha256').update(token).digest('hex'), expiresAt);
    return token;
  }

  // I verify a candidate only when the matching hashed token is still within its one-hour window.
  function VerifyCandidateEmail(token) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return false;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    return database.VerifyEmail(hash, new Date().toISOString());
  }

  // I issue a reset link only for a real active account. The route always returns the same public response.
  function CreatePasswordReset(email) {
    const record = typeof email === 'string' ? database.FindActiveByEmail(email.trim().toLowerCase()) : null;
    if (!record) return null;
    const token = crypto.randomBytes(32).toString('base64url');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + (config.passwordResetMinutes || 30) * 60 * 1000).toISOString();
    database.SetPasswordResetToken(record.id, hash, expiresAt);
    return { token, email: record.email, username: record.username };
  }

  // I consume a reset token in the same SQL update that changes the password, so it cannot be used twice.
  async function ResetPassword(token, nextPassword) {
    const InvalidLink = { ok: false, error: 'That reset link is invalid or has expired. Request a new one.' };
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return InvalidLink;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const record = database.FindPasswordReset(hash, new Date().toISOString());
    if (!record) return InvalidLink;
    // The link is good, so a refused password gets its own message and the link stays usable.
    const missing = FindMissingPasswordRequirements(nextPassword, record.username);
    if (missing.length > 0) return { ok: false, error: missing.join(' ') };
    const isChanged = database.CompletePasswordReset(record.id, hash, new Date().toISOString(), await HashPassword(nextPassword));
    return isChanged ? { ok: true } : InvalidLink;
  }

  // I let a signed-in candidate request another verification link without exposing account existence to visitors.
  function ResendVerification(user) {
    const record = database.FindByUsername(user.username);
    if (!record || record.role !== Roles.CANDIDATE || record.emailVerified) return null;
    return { token: CreateVerification(record.id), email: record.email };
  }

  // I create the demo accounts and the interviewer roster if they are not there yet, all using the shared
  // demo password from .env. I skip ones that already exist, so restarting the app never overwrites anything.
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
  }

  // I add names and emails to seeded staff that do not have them yet, including older databases.
  function GiveSeedAccountsTheirNames() {
    for (const account of SeedAccounts) {
      const saved = database.FindByUsername(account.username);
      if (account.firstName && saved && !saved.firstName) {
        database.SetNames(account.username, account.firstName, account.lastName, account.username + '@' + Brand.domain);
      }
    }
  }

  // I change a person's own password after checking the current one and the password rules. A successful
  // change also clears the "must change password" flag.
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

  // I set the job role and seniority of any demo or seeded account that has a profile defined but does not
  // have one saved yet. I run it on every start, so accounts created before staff profiles existed pick one
  // up, and I never overwrite a profile someone has already set.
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
