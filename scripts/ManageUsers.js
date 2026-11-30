'use strict';

// A small admin tool I use until a proper admin screen exists. Run it through npm, for example:
//   npm run users
//   npm run set-role -- hr.recruiter INTERVIEWER
//   npm run create-user -- jane.doe HR_RECRUITER "Jane Doe"
//   npm run reset-password -- jane.doe
//   npm run set-profile -- interviewer.01 "Software Engineering" SENIOR
const crypto = require('crypto');
const { LoadEnvironment } = require('../src/config/Environment');
const { OpenDatabase } = require('../src/database/Database');
const { CreateAccountService } = require('../src/auth/AccountService');
const { HashPassword } = require('../src/auth/PasswordHasher');
const { Roles, IsValidRole } = require('../src/config/Roles');
const { SeniorityLabels } = require('../src/config/RequestWorkflow');
const { NormalizeUsername } = require('../src/util/InputValidation');
const Logger = require('../src/util/Logger');

// Makes a random 14-character password for accounts created or reset by the admin tool. It leaves out
// look-alike characters (like 0/O and 1/l) so the password is easy to read out, and it throws away
// random bytes that would favour some characters over others. The person is expected to change it.
function GenerateTemporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let result = '';
  while (result.length < 14) {
    const byte = crypto.randomBytes(1)[0];
    if (byte < 232) {
      result += alphabet[byte % alphabet.length];
    }
  }
  return result;
}

// Prints a message and stops the tool with an error code. I use it for wrong usage, like a missing
// username, so the tool explains what to type instead of failing quietly.
function ExitWithMessage(message) {
  console.error(message);
  process.exit(1);
}

// Reads the command typed after "npm run ..." and carries it out: list users, change a role, create a
// user, or reset a password. It opens the database, does one job, and closes it again.
async function RunAdminCommand() {
  const [command, ...args] = process.argv.slice(2);
  const config = LoadEnvironment();
  const database = OpenDatabase(config.databasePath);
  const accounts = CreateAccountService(database, config, Logger);

  if (command === 'list') {
    console.table(database.ListUsers());
  } else if (command === 'set-role') {
    const username = NormalizeUsername(args[0]);
    const role = args[1];
    if (!username || !IsValidRole(role)) {
      ExitWithMessage('Usage: npm run set-role -- <username> <ROLE>\nRoles: ' + Object.keys(Roles).join(', '));
    }
    console.log(database.SetRole(username, role) ? 'Updated ' + username + ' to ' + role + '.' : 'No user named ' + username + '.');
  } else if (command === 'create-user') {
    const username = NormalizeUsername(args[0]);
    const role = args[1];
    const displayName = (args[2] || '').trim();
    if (!username || !IsValidRole(role) || displayName.length < 2) {
      ExitWithMessage('Usage: npm run create-user -- <username> <ROLE> "<Display Name>"\nRoles: ' + Object.keys(Roles).join(', '));
    }
    const password = GenerateTemporaryPassword();
    const result = await accounts.CreateUserWithRole({ username, displayName, password, role });
    if (!result.ok) {
      ExitWithMessage('That username already exists.');
    }
    console.log('Created ' + username + ' (' + role + '). Temporary password, shown once: ' + password);
  } else if (command === 'reset-password') {
    const username = NormalizeUsername(args[0]);
    if (!username) {
      ExitWithMessage('Usage: npm run reset-password -- <username>');
    }
    const password = GenerateTemporaryPassword();
    const changed = database.SetPasswordHash(username, await HashPassword(password));
    console.log(changed ? 'New password for ' + username + ', shown once: ' + password : 'No user named ' + username + '.');
  } else if (command === 'set-profile') {
    const username = NormalizeUsername(args[0]);
    const jobRole = database.jobRoles.FindByName((args[1] || '').trim());
    const seniority = args[2];
    if (!username || !jobRole || !Object.prototype.hasOwnProperty.call(SeniorityLabels, seniority)) {
      ExitWithMessage(
        'Usage: npm run set-profile -- <username> "<Job role name>" <SENIORITY>\n' +
        'Job roles: ' + database.jobRoles.ListAll().map((role) => role.name).join(', ') + '\n' +
        'Seniority: ' + Object.keys(SeniorityLabels).join(', ')
      );
    }
    console.log(database.SetStaffProfile(username, jobRole.id, seniority)
      ? 'Set ' + username + ' to ' + jobRole.name + ' (' + seniority + ').'
      : 'No user named ' + username + '.');
  } else {
    ExitWithMessage('Commands: list | set-role | create-user | reset-password | set-profile');
  }
  database.Close();
}

RunAdminCommand().catch((error) => ExitWithMessage('Failed: ' + error.message));
