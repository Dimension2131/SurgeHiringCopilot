'use strict';

const { Roles } = require('./Roles');

const RolesThatCanCreate = Object.freeze([Roles.PROJECT_LEADER]);
const RolesThatCanSeeAll = Object.freeze([Roles.HR_RECRUITER, Roles.MANAGEMENT_VIEWER]);
const RolesThatCanReview = Object.freeze([Roles.HR_RECRUITER]);
function CanCreateRequests(role) {
  return RolesThatCanCreate.includes(role);
}

function CanSeeAllRequests(role) {
  return RolesThatCanSeeAll.includes(role);
}

function CanReviewRequests(role) {
  return RolesThatCanReview.includes(role);
}

function CanUseRequestsPage(role) {
  return CanCreateRequests(role) || CanSeeAllRequests(role);
}

function CanOpenRequestsPage(role) {
  return CanUseRequestsPage(role);
}

module.exports = {
  CanCreateRequests, CanSeeAllRequests, CanReviewRequests, CanUseRequestsPage, CanOpenRequestsPage,
};
