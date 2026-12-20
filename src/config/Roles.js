'use strict';

const Roles = Object.freeze({
  IT_ADMIN: 'IT_ADMIN',
  PROJECT_LEADER: 'PROJECT_LEADER',
  HR_RECRUITER: 'HR_RECRUITER',
  EMPLOYEE: 'EMPLOYEE',
  CANDIDATE: 'CANDIDATE',
  MANAGEMENT_VIEWER: 'MANAGEMENT_VIEWER',
});

const RoleLabels = Object.freeze({
  IT_ADMIN: 'IT administrator',
  PROJECT_LEADER: 'Project leader',
  HR_RECRUITER: 'HR / recruiter',
  EMPLOYEE: 'Employee',
  CANDIDATE: 'Candidate',
  MANAGEMENT_VIEWER: 'Management viewer',
});

function IsValidRole(role) {
  return typeof role === 'string' && Object.prototype.hasOwnProperty.call(Roles, role);
}

module.exports = { Roles, RoleLabels, IsValidRole };
