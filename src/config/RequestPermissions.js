'use strict';

const { Roles } = require('./Roles');

// I decide here which roles may do what with job requisitions, and nowhere else, so changing who can do
// what means editing the three short lists below and nothing else.
const RolesThatCanCreate = Object.freeze([Roles.PROJECT_LEADER]);
const RolesThatCanSeeAll = Object.freeze([Roles.HR_RECRUITER, Roles.MANAGEMENT_VIEWER]);
const RolesThatCanReview = Object.freeze([Roles.HR_RECRUITER]);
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

// I decide whether a role may use the choices the requisition form needs (the job role and interview
// template lists).
function CanUseRequestsPage(role) {
  return CanCreateRequests(role) || CanSeeAllRequests(role);
}

// I decide whether a role gets the job requisitions page at all: the people who use the form or see every
// requisition. Employees, interviewers and candidates have no reason to see it.
function CanOpenRequestsPage(role) {
  return CanUseRequestsPage(role);
}

module.exports = {
  CanCreateRequests, CanSeeAllRequests, CanReviewRequests, CanUseRequestsPage, CanOpenRequestsPage,
};
