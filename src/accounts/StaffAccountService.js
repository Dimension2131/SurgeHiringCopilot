'use strict';

const { Brand } = require('../config/Brand');

const crypto = require('crypto');
const { HashPassword } = require('../auth/PasswordHasher');
const { Roles, RoleLabels, IsValidRole } = require('../config/Roles');
const { SeniorityLabels } = require('../config/RequestWorkflow');

const NamePattern = /^[\p{L}\p{M}][\p{L}\p{M}' -]{0,29}$/u;
const EmailDomain = Brand.domain;

function GenerateTemporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let password = '';
  while (!/[a-z]/i.test(password) || !/[0-9]/.test(password)) {
    password = Array.from({ length: 14 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  }
  return password;
}

function ToPlainName(name) {
  return name.normalize('NFD').toLowerCase().replace(/[^a-z]/g, '').slice(0, 14);
}

function CreateStaffAccountService(database, { releaseInterviewerBookings = () => 0 } = {}) {
  function Refuse(status, error, fields) {
    return { ok: false, status, error, fields };
  }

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

  function FindFreeUsername(firstName, lastName) {
    const base = ToPlainName(firstName) + '.' + ToPlainName(lastName);
    let username = base;
    for (let number = 2; database.FindByUsername(username); number += 1) username = base + number;
    return username;
  }

  function List() {
    return {
      ok: true,
      users: database.ListUsers().filter((user) => user.role !== Roles.CANDIDATE),
      roles: Object.entries(RoleLabels).filter(([key]) => key !== Roles.CANDIDATE),
      jobRoles: database.jobRoles.ListAll().map((role) => [role.id, role.name]),
      seniorities: Object.entries(SeniorityLabels),
    };
  }

  async function Create(body) {
    const form = ReadForm(body);
    if (!form.ok) return form;
    const password = GenerateTemporaryPassword();
    const passwordHash = await HashPassword(password);
    const { firstName, lastName, role, jobRoleId, seniority } = form.values;
    const username = FindFreeUsername(firstName, lastName);
    database.CreateUser({ username, displayName: firstName + ' ' + lastName, passwordHash, role });
    database.SetNames(username, firstName, lastName, username + '@' + EmailDomain);
    database.SetStaffProfile(username, jobRoleId, seniority);
    database.SetPassword(username, passwordHash, true);
    return { ok: true, username, password };
  }

  function FindStaff(username) {
    const user = database.FindByUsername(String(username));
    return user && user.role !== Roles.CANDIDATE ? user : null;
  }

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

  async function ResetPassword(actor, username) {
    const user = FindStaff(username);
    if (!user) return Refuse(404, 'No staff account with that username.');
    if (user.id === actor.id) return Refuse(409, 'Use Change password for your own account.');
    const password = GenerateTemporaryPassword();
    database.SetPassword(user.username, await HashPassword(password), true);
    return { ok: true, username: user.username, password };
  }

  function SetActive(actor, username, isActive) {
    const user = FindStaff(username);
    if (!user) return Refuse(404, 'No staff account with that username.');
    if (user.id === actor.id) return Refuse(409, "You can't deactivate your own account.");
    const wasActive = Boolean(user.isActive);
    database.SetActive(user.username, isActive);
    if (isActive || !wasActive) return { ok: true, releasedInterviews: 0 };
    try {
      return { ok: true, releasedInterviews: releaseInterviewerBookings({ id: user.id, displayName: user.displayName }) };
    } catch (error) {
      return { ok: true, releasedInterviews: 0, releaseFailed: true };
    }
  }

  return { List, Create, Update, ResetPassword, SetActive };
}

module.exports = { CreateStaffAccountService, GenerateTemporaryPassword };
