'use strict';

const { CanUseRequestsPage } = require('../config/RequestPermissions');
const { CanManageJobRoles } = require('../config/JobRolePermissions');
const { ValidateJobRoleName } = require('../util/JobRoleValidation');

// I bundle the rules for job roles: who may see the list, and who may add, hide or show job roles. The
// routes call this and know nothing about SQL.
function CreateJobRoleService(jobRoleStore, logger) {
  // I build the standard "no" answer the routes use: a status, a message and optional per-field messages.
  function Refuse(status, error, fields) {
    return { ok: false, status, error, fields: fields || undefined };
  }

  // I list the job roles that can be picked on the job requisition form (hidden ones are left out). Anyone
  // who can use the job requisitions page may see them.
  function ListChoosableJobRoles(user) {
    if (!CanUseRequestsPage(user.role)) {
      return Refuse(403, "You don't have access to do that.");
    }
    return { ok: true, jobRoles: jobRoleStore.ListActive() };
  }

  // I list every job role, hidden ones included, for the page where HR manages them.
  function ListAllJobRoles(user) {
    if (!CanManageJobRoles(user.role)) {
      return Refuse(403, "You don't have access to do that.");
    }
    return { ok: true, jobRoles: jobRoleStore.ListAll() };
  }

  // I add a new job role. I check the name, and I refuse one that already exists, so the list never holds
  // two job roles that look the same.
  function AddJobRole(user, body) {
    if (!CanManageJobRoles(user.role)) {
      return Refuse(403, "You don't have access to do that.");
    }
    const name = ValidateJobRoleName(body.name);
    if (!name.ok) {
      return Refuse(400, name.error, { name: name.error });
    }
    const added = jobRoleStore.Add(name.value);
    if (!added.ok) {
      return Refuse(409, 'That job role already exists.', { name: 'That job role already exists.' });
    }
    logger.LogInfo('Job role "' + name.value + '" added by "' + user.username + '"');
    return { ok: true, id: added.id };
  }

  // I hide or show a job role. Hiding takes it out of the dropdown for new requisitions; requisitions and
  // staff that already use it are not affected.
  function SetJobRoleActive(user, id, body) {
    if (!CanManageJobRoles(user.role)) {
      return Refuse(403, "You don't have access to do that.");
    }
    if (typeof body.isActive !== 'boolean') {
      return Refuse(400, 'Please say whether the job role should be shown or hidden.');
    }
    if (!jobRoleStore.SetActive(id, body.isActive)) {
      return Refuse(404, "That job role doesn't exist.");
    }
    logger.LogInfo('Job role ' + id + (body.isActive ? ' shown' : ' hidden') + ' by "' + user.username + '"');
    return { ok: true };
  }

  return { ListChoosableJobRoles, ListAllJobRoles, AddJobRole, SetJobRoleActive };
}

module.exports = { CreateJobRoleService };
