'use strict';

const { Roles } = require('./Roles');

// I let only HR add or hide job roles, because HR knows what the company hires for.
const RolesThatCanManageJobRoles = Object.freeze([Roles.HR_RECRUITER]);

// I check whether this sign-in role may add, hide or show job roles.
function CanManageJobRoles(role) {
  return RolesThatCanManageJobRoles.includes(role);
}

module.exports = { CanManageJobRoles };
