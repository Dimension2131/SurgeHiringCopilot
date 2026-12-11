'use strict';

const { Roles } = require('./Roles');

// I decide here which roles may do what with job requisitions, and nowhere else, so changing who can do
// what means editing the three short lists below and nothing else.
const RolesThatCanCreate = Object.freeze([Roles.PROJECT_LEADER]);
const RolesThatCanSeeAll = Object.freeze([Roles.HR_RECRUITER, Roles.MANAGEMENT_VIEWER]);
const RolesThatCanReview = Object.freeze([Roles.HR_RECRUITER]);
// Hiring managers read the requisitions they are assigned to (the service checks which ones).
const RolesThatCanReadAssigned = Object.freeze([Roles.HIRING_MANAGER]);

// Project Leaders write requisitions, and they can see their own.
function CanCreateRequests(role) {
  return RolesThatCanCreate.includes(role);
}

// HR and management can see every requisition. Management only reads.
function CanSeeAllRequests(role) {
  return RolesThatCanSeeAll.includes(role);
}

// Only HR runs the review steps (open, send back, proceed). A Project Leader's edit and withdraw are
// checked by ownership in the service instead.
function CanReviewRequests(role) {
  return RolesThatCanReview.includes(role);
}

// I say whether a role may read the requisitions that name them as hiring manager. They only ever see
// their own, and they cannot change anything.
function CanReadAssignedRequests(role) {
  return RolesThatCanReadAssigned.includes(role);
}

// I decide whether a role may use the choices the requisition form needs (the job role and interview
// template lists). Hiring managers never fill in the form, so they are not on this list.
function CanUseRequestsPage(role) {
  return CanCreateRequests(role) || CanSeeAllRequests(role);
}

// I decide whether a role gets the job requisitions page at all: the people who use the form or see every
// requisition, plus hiring managers, who only see the ones assigned to them. Interviewers and candidates
// have no reason to see it, so they are turned away.
function CanOpenRequestsPage(role) {
  return CanUseRequestsPage(role) || CanReadAssignedRequests(role);
}

module.exports = {
  CanCreateRequests, CanSeeAllRequests, CanReviewRequests, CanReadAssignedRequests, CanUseRequestsPage, CanOpenRequestsPage,
};
