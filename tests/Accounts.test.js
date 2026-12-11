'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OpenDatabase } = require('../src/database/Database');
const { CreateAccountService } = require('../src/auth/AccountService');
const { CreateStaffAccountService } = require('../src/accounts/StaffAccountService');

const Quiet = { LogInfo() {}, LogWarn() {}, LogError() {} };
const Form = { firstName: 'Jane', lastName: 'Doe', role: 'HR_RECRUITER' };
const Admin = { id: 0 };

test('accounts: suffix, forced change, reset and deactivate', async () => {
  const database = OpenDatabase(':memory:');
  const accounts = CreateAccountService(database, {}, Quiet);
  const admin = CreateStaffAccountService(database);
  const first = await admin.Create(Form);
  assert.equal(first.username, 'jane.doe');
  assert.equal((await admin.Create(Form)).username, 'jane.doe2');
  const user = await accounts.Authenticate('jane.doe', first.password);
  assert.equal(Boolean(accounts.FindActiveUser(user.id).mustChangePassword), true);
  assert.equal((await accounts.ChangePassword(user, first.password, 'brand-new-pw-7')).ok, true);
  assert.equal(Boolean(accounts.FindActiveUser(user.id).mustChangePassword), false);
  const reset = await admin.ResetPassword(Admin, 'jane.doe');
  assert.equal(await accounts.Authenticate('jane.doe', 'brand-new-pw-7'), null);
  admin.SetActive(Admin, 'jane.doe', false);
  assert.equal(await accounts.Authenticate('jane.doe', reset.password), null);
  assert.equal(admin.SetActive(user, 'jane.doe', false).status, 409);
  assert.equal((await admin.Create({ ...Form, role: 'CANDIDATE' })).status, 400);
  database.Close();
});

test('accounts: seed gives 7 demo accounts and 15 interviewers', async () => {
  const database = OpenDatabase(':memory:');
  await CreateAccountService(database, { demoSharedPassword: 'seed-pw-123' }, Quiet).SeedDemoAccounts();
  assert.equal(database.ListUsers().length, 22);
  assert.equal(database.FindByUsername('nimal.perera').seniority, 'INTERN');
  database.Close();
});
