'use strict';

const { Roles } = require('./Roles');

const RolesThatCanManageJobRoles = Object.freeze([Roles.HR_RECRUITER]);

function CanManageJobRoles(role) {
  return RolesThatCanManageJobRoles.includes(role);
}

module.exports = { CanManageJobRoles };
