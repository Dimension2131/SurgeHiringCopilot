'use strict';

const { Roles } = require('./Roles');

function CanBookInterviews(role) {
  return role === Roles.HR_RECRUITER;
}

const InterviewingRoles = Object.freeze([Roles.EMPLOYEE, Roles.PROJECT_LEADER]);

function CanRespondToInterviews(role) {
  return InterviewingRoles.includes(role);
}

function CanOpenInterviewsPage(role) {
  return CanBookInterviews(role) || CanRespondToInterviews(role);
}

function CanViewOwnInterviews(role) {
  return role === Roles.CANDIDATE;
}

function CanScoreInterviews(role) {
  return InterviewingRoles.includes(role);
}

function CanViewInterviewScores(role) {
  return role === Roles.HR_RECRUITER;
}

function CanCompleteInterviewPhases(role) {
  return role === Roles.HR_RECRUITER || role === Roles.PROJECT_LEADER;
}

module.exports = { InterviewingRoles, CanCompleteInterviewPhases, CanBookInterviews, CanRespondToInterviews, CanOpenInterviewsPage, CanViewOwnInterviews, CanScoreInterviews, CanViewInterviewScores };
