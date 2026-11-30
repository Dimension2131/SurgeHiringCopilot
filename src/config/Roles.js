'use strict';

// This is the one place where I define the roles in the app. A person's role is stored in the
// database, and nothing the browser sends can pick or change it, so nobody can promote themselves.
const Roles = Object.freeze({
  IT_ADMIN: 'IT_ADMIN',
  PROJECT_LEADER: 'PROJECT_LEADER',
  HR_RECRUITER: 'HR_RECRUITER',
  INTERVIEWER: 'INTERVIEWER',
  HIRING_MANAGER: 'HIRING_MANAGER',
  CANDIDATE: 'CANDIDATE',
  MANAGEMENT_VIEWER: 'MANAGEMENT_VIEWER',
});

// The friendly names that appear on screen. I keep them next to the roles so adding a new role
// only means editing this one file.
const RoleLabels = Object.freeze({
  IT_ADMIN: 'IT administrator',
  PROJECT_LEADER: 'Project leader',
  HR_RECRUITER: 'HR / recruiter',
  INTERVIEWER: 'Interviewer',
  HIRING_MANAGER: 'Hiring manager',
  CANDIDATE: 'Candidate',
  MANAGEMENT_VIEWER: 'Management viewer',
});

// Checks that a value really is one of the roles above. I call this before saving a role so a typo
// (or a tampered request) can never put an unknown role into the database.
function IsValidRole(role) {
  return typeof role === 'string' && Object.prototype.hasOwnProperty.call(Roles, role);
}

module.exports = { Roles, RoleLabels, IsValidRole };
