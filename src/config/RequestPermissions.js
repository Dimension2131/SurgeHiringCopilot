'use strict';

const { Roles } = require('./Roles');

// Which roles may do what with hiring requests. This is the only place those decisions are made, so
// swapping who can do what means editing three short lists here and nothing else.
const RolesThatCanCreate = Object.freeze([Roles.PROJECT_LEADER]);
const RolesThatCanSeeAll = Object.freeze([Roles.HR_RECRUITER, Roles.IT_ADMIN, Roles.MANAGEMENT_VIEWER]);
const RolesThatCanReview = Object.freeze([Roles.HR_RECRUITER]);

// Project Leaders write requests (and can see their own).
function CanCreateRequests(role) {
  return RolesThatCanCreate.includes(role);
}

// HR, IT admins and management can see every request. Management and IT admins are read-only.
function CanSeeAllRequests(role) {
  return RolesThatCanSeeAll.includes(role);
}

// Only HR can change a request's status or edit its job description.
function CanReviewRequests(role) {
  return RolesThatCanReview.includes(role);
}

// Whether a role gets the hiring requests page at all. Interviewers, hiring managers and candidates
// have no reason to see it, so they are turned away.
function CanUseRequestsPage(role) {
  return CanCreateRequests(role) || CanSeeAllRequests(role);
}

module.exports = { CanCreateRequests, CanSeeAllRequests, CanReviewRequests, CanUseRequestsPage };
