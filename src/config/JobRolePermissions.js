'use strict';

const { Roles } = require('./Roles');

// Which sign-in roles may add or hide job roles. HR knows which kinds of people the company hires, and the
// IT administrator looks after the app's settings, so both can. Everyone else can only pick from the list.
const RolesThatCanManageJobRoles = Object.freeze([Roles.HR_RECRUITER, Roles.IT_ADMIN]);

// Whether this sign-in role may add, hide or show job roles.
function CanManageJobRoles(role) {
  return RolesThatCanManageJobRoles.includes(role);
}

module.exports = { CanManageJobRoles };
