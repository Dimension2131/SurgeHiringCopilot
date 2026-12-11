'use strict';

// This is a command-line tool for managing accounts without the website. The Accounts page does most of the
// same jobs, but the tool also works when nobody can sign in. Run it through npm, for example:
//   npm run users
//   npm run set-role -- hr.recruiter INTERVIEWER
//   npm run create-user -- HR_RECRUITER Jane Doe
//   npm run reset-password -- jane.doe
//   npm run set-profile -- interviewer.01 "Software Engineering" SENIOR
const { CreateStaffAccountService, GenerateTemporaryPassword } = require('../src/accounts/StaffAccountService');
const { LoadEnvironment } = require('../src/config/AppSettings');
const { OpenDatabase } = require('../src/database/Database');
const { CreateAccountService } = require('../src/auth/AccountService');
const { HashPassword } = require('../src/auth/PasswordHasher');
const { Roles, IsValidRole } = require('../src/config/Roles');
const { SeniorityLabels } = require('../src/config/RequestWorkflow');
const { NormalizeUsername } = require('../src/util/InputValidation');
const Logger = require('../src/util/Logger');

// Prints a message and stops the tool with an error code. I use it for wrong usage, like a missing
// username, so the tool explains what to type instead of failing quietly.
function ExitWithMessage(message) {
  console.error(message);
  process.exit(1);
}

// I read the command typed after "npm run ..." and carry it out: list users, change a role, create a user,
// reset a password or set a staff profile. I open the database, do one job, and close it again.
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
    const [role, firstName, lastName, jobRoleName, seniority] = args;
    const jobRole = database.jobRoles.FindByName(jobRoleName || '');
    const result = await CreateStaffAccountService(database).Create({ role, firstName, lastName, jobRoleId: jobRole && jobRole.id, seniority });
    if (!result.ok) {
      ExitWithMessage('Usage: npm run create-user -- <ROLE> <First> <Last> ["<Job role>" <SENIORITY>]\n' + Object.values(result.fields).join('\n'));
    }
    console.log('Created ' + result.username + '. Temporary password, shown once: ' + result.password);
  } else if (command === 'reset-password') {
    const username = NormalizeUsername(args[0]);
    if (!username) {
      ExitWithMessage('Usage: npm run reset-password -- <username>');
    }
    const password = GenerateTemporaryPassword();
    const changed = database.SetPassword(username, await HashPassword(password), true);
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
