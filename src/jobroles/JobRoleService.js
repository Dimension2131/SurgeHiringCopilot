'use strict';

const { CanUseRequestsPage } = require('../config/RequestPermissions');
const { CanManageJobRoles } = require('../config/JobRolePermissions');
const { ValidateJobRoleName } = require('../util/JobRoleValidation');

function CreateJobRoleService(jobRoleStore, logger) {
  function Refuse(status, error, fields) {
    return { ok: false, status, error, fields: fields || undefined };
  }

  function ListChoosableJobRoles(user) {
    if (!CanUseRequestsPage(user.role)) {
      return Refuse(403, "You don't have access to do that.");
    }
    return { ok: true, jobRoles: jobRoleStore.ListActive() };
  }

  function ListAllJobRoles(user) {
    if (!CanManageJobRoles(user.role)) {
      return Refuse(403, "You don't have access to do that.");
    }
    return { ok: true, jobRoles: jobRoleStore.ListAll() };
  }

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
