'use strict';

const { Roles } = require('./Roles');

const RolesThatCanViewScreening = Object.freeze([Roles.HR_RECRUITER]);

function CanViewScreening(role) {
  return RolesThatCanViewScreening.includes(role);
}

module.exports = { CanViewScreening };
