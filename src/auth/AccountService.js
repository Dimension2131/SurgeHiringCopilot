'use strict';

const { HashPassword, VerifyPassword, VerifyAgainstDummy } = require('./PasswordHasher');
const { Roles } = require('../config/Roles');
const { DemoAccounts } = require('../config/DemoAccounts');

// Bundles the account rules (checking a sign-in, creating accounts) into one object. The web routes
// call this and know nothing about SQL or hashing, which keeps each file focused on one job and means
// I could swap the database later without touching the routes.
function CreateAccountService(database, config, logger) {
  // Checks a username and password. It returns the person's details if they are right, or null if
  // they are not. A missing or deactivated account still goes through the slow dummy check, so a wrong
  // username and a wrong password look and feel identical from outside.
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

  // Looks up a person by id, only if they are still active. The app calls this on every request so
  // their current role is always what the database says.
  function FindActiveUser(id) {
    return database.FindActiveById(id);
  }

  // Creates an account with whatever role is given: it hashes the password first, then saves the user.
  // It is used for the demo accounts and by the admin tool. The public sign-up never calls it directly.
  async function CreateUserWithRole({ username, displayName, password, role }) {
    const passwordHash = await HashPassword(password);
    return database.CreateUser({ username, displayName, passwordHash, role });
  }

  // Creates a candidate account for the public sign-up page. The role is fixed to CANDIDATE here in
  // the code, not read from the request, so nobody can sign themselves up as staff.
  async function RegisterCandidate({ username, displayName, password }) {
    return CreateUserWithRole({ username, displayName, password, role: Roles.CANDIDATE });
  }

  // Creates the seven demo accounts if they are not there yet, all using the shared demo password from
  // .env. It skips ones that already exist, so restarting the app never overwrites anything.
  async function SeedDemoAccounts() {
    let created = 0;
    for (const account of DemoAccounts) {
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
  }

  // Sets the job role and seniority of any demo account that has a profile defined but does not have one
  // saved yet. It runs on every start, so demo accounts created before staff profiles existed pick one up,
  // and it never overwrites a profile someone has already set.
  function GiveDemoAccountsTheirProfiles() {
    for (const account of DemoAccounts) {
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

  return { Authenticate, FindActiveUser, CreateUserWithRole, RegisterCandidate, SeedDemoAccounts };
}

module.exports = { CreateAccountService };
