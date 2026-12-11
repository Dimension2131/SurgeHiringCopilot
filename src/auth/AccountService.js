'use strict';

const { HashPassword, VerifyPassword, VerifyAgainstDummy } = require('./PasswordHasher');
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
    return { id: record.id, username: record.username, displayName: record.displayName, role: record.role };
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
  async function RegisterCandidate({ username, displayName, password }) {
    return CreateUserWithRole({ username, displayName, password, role: Roles.CANDIDATE });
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
        database.SetNames(account.username, account.firstName, account.lastName, account.username + '@surgehiring.example');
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

  return { Authenticate, FindActiveUser, CreateUserWithRole, RegisterCandidate, SeedDemoAccounts, ChangePassword };
}

module.exports = { CreateAccountService };
