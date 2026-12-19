'use strict';

const { Brand } = require('../config/Brand');

const crypto = require('crypto');
const { HashPassword } = require('../auth/PasswordHasher');
const { Roles, RoleLabels, IsValidRole } = require('../config/Roles');
const { SeniorityLabels } = require('../config/RequestWorkflow');

// A name is up to 30 characters: letters, apostrophes, spaces and dashes.
const NamePattern = /^[\p{L}\p{M}][\p{L}\p{M}' -]{0,29}$/u;
// Every staff email is the username at this made-up domain.
const EmailDomain = Brand.domain;

// I make a random password that always has a letter and a number, so it passes my own password rules.
function GenerateTemporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let password = '';
  while (!/[a-z]/i.test(password) || !/[0-9]/.test(password)) {
    password = Array.from({ length: 14 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  }
  return password;
}

// I turn a name into the plain a-z part of a username, dropping accents, spaces and punctuation.
function ToPlainName(name) {
  return name.normalize('NFD').toLowerCase().replace(/[^a-z]/g, '').slice(0, 14);
}

// I handle everything the IT administrator can do with staff accounts. Candidates are left out on purpose.
function CreateStaffAccountService(database) {
  // I build one shape for every refusal, so the routes can pass it straight on.
  function Refuse(status, error, fields) {
    return { ok: false, status, error, fields };
  }

  // I check the form and return either the cleaned values or a message for each bad field.
  function ReadForm(body) {
    const firstName = String(body.firstName || '').trim();
    const lastName = String(body.lastName || '').trim();
    const jobRoleId = Number(body.jobRoleId) || null;
    const seniority = body.seniority || null;
    const fields = {};
    if (!NamePattern.test(firstName) || !ToPlainName(firstName)) fields.firstName = 'Enter a first name using English letters.';
    if (!NamePattern.test(lastName) || !ToPlainName(lastName)) fields.lastName = 'Enter a last name using English letters.';
    if (!IsValidRole(body.role) || body.role === Roles.CANDIDATE) fields.role = 'Pick a staff role.';
    if (jobRoleId && !database.jobRoles.ListAll().some((role) => role.id === jobRoleId)) fields.jobRoleId = 'Pick a job role from the list.';
    if (seniority && !Object.hasOwn(SeniorityLabels, seniority)) fields.seniority = 'Pick a seniority from the list.';
    if (body.role === Roles.EMPLOYEE && (!jobRoleId || !seniority)) fields.jobRoleId = 'Employees need a job role and a seniority.';
    if (Object.keys(fields).length) return Refuse(400, 'Please check the details.', fields);
    return { ok: true, values: { firstName, lastName, role: body.role, jobRoleId, seniority } };
  }

  // I find firstname.lastname, adding 2, 3 and so on while somebody else already has it.
  function FindFreeUsername(firstName, lastName) {
    const base = ToPlainName(firstName) + '.' + ToPlainName(lastName);
    let username = base;
    for (let number = 2; database.FindByUsername(username); number += 1) username = base + number;
    return username;
  }

  // I return the staff list plus the choices the form needs.
  function List() {
    return {
      ok: true,
      users: database.ListUsers().filter((user) => user.role !== Roles.CANDIDATE),
      roles: Object.entries(RoleLabels).filter(([key]) => key !== Roles.CANDIDATE),
      jobRoles: database.jobRoles.ListAll().map((role) => [role.id, role.name]),
      seniorities: Object.entries(SeniorityLabels),
    };
  }

  // I create the account with a temporary password that has to be changed at first sign-in.
  async function Create(body) {
    const form = ReadForm(body);
    if (!form.ok) return form;
    const password = GenerateTemporaryPassword();
    const passwordHash = await HashPassword(password);
    // I pick the username after the slow hashing, so two quick requests cannot both take it.
    const { firstName, lastName, role, jobRoleId, seniority } = form.values;
    const username = FindFreeUsername(firstName, lastName);
    database.CreateUser({ username, displayName: firstName + ' ' + lastName, passwordHash, role });
    database.SetNames(username, firstName, lastName, username + '@' + EmailDomain);
    database.SetStaffProfile(username, jobRoleId, seniority);
    database.SetPassword(username, passwordHash, true);
    return { ok: true, username, password };
  }

  // I find a staff account, treating candidates as if they did not exist here.
  function FindStaff(username) {
    const user = database.FindByUsername(String(username));
    return user && user.role !== Roles.CANDIDATE ? user : null;
  }

  // I save new details. The username and email stay as they were, so the person can still sign in.
  function Update(actor, username, body) {
    const user = FindStaff(username);
    if (!user) return Refuse(404, 'No staff account with that username.');
    const form = ReadForm(body);
    if (!form.ok) return form;
    const { firstName, lastName, role, jobRoleId, seniority } = form.values;
    if (user.id === actor.id && role !== user.role) return Refuse(409, "You can't change your own role.");
    database.SetNames(user.username, firstName, lastName, user.username + '@' + EmailDomain);
    database.SetRole(user.username, role);
    database.SetStaffProfile(user.username, jobRoleId, seniority);
    return { ok: true };
  }

  // I replace the password with a new temporary one.
  async function ResetPassword(actor, username) {
    const user = FindStaff(username);
    if (!user) return Refuse(404, 'No staff account with that username.');
    if (user.id === actor.id) return Refuse(409, 'Use Change password for your own account.');
    const password = GenerateTemporaryPassword();
    database.SetPassword(user.username, await HashPassword(password), true);
    return { ok: true, username: user.username, password };
  }

  // I switch an account off or back on. Nobody can switch off their own, which avoids a lock-out.
  function SetActive(actor, username, isActive) {
    const user = FindStaff(username);
    if (!user) return Refuse(404, 'No staff account with that username.');
    if (user.id === actor.id) return Refuse(409, "You can't deactivate your own account.");
    database.SetActive(user.username, isActive);
    return { ok: true };
  }

  return { List, Create, Update, ResetPassword, SetActive };
}

module.exports = { CreateStaffAccountService, GenerateTemporaryPassword };
