'use strict';

const { Roles } = require('./Roles');

// I decide here who may book interviews and who may answer them. HR books; the interviewer who was
// suggested accepts or declines. Nobody else gets in, and the IT admin never sees candidates.
function CanBookInterviews(role) {
  return role === Roles.HR_RECRUITER;
}

// These roles can be matched as interviewers. A booking still has to name the person.
const InterviewingRoles = Object.freeze([Roles.EMPLOYEE, Roles.PROJECT_LEADER]);

// I say whether a role can be asked to accept or decline an interview. The service also checks that the
// booking belongs to the signed-in person.
function CanRespondToInterviews(role) {
  return InterviewingRoles.includes(role);
}

// I say whether a role may open the interviews page at all.
function CanOpenInterviewsPage(role) {
  return CanBookInterviews(role) || CanRespondToInterviews(role);
}

// I say whether a role is a candidate who may see and accept their own interview dates.
function CanViewOwnInterviews(role) {
  return role === Roles.CANDIDATE;
}

// I say whether a role may score interviews. The service also checks that the booking is the person's own.
function CanScoreInterviews(role) {
  return InterviewingRoles.includes(role);
}

// I say whether a role may read the scores interviewers saved. HR reads them; nobody else does yet.
function CanViewInterviewScores(role) {
  return role === Roles.HR_RECRUITER;
}

// I say whether a role may mark an unscored interview phase completed: HR for the HR chat, the Project Lead for the
// final conversation. The service also checks which phase and, for the Project Lead, that they are the hiring manager.
function CanCompleteInterviewPhases(role) {
  return role === Roles.HR_RECRUITER || role === Roles.PROJECT_LEADER;
}

module.exports = { InterviewingRoles, CanCompleteInterviewPhases, CanBookInterviews, CanRespondToInterviews, CanOpenInterviewsPage, CanViewOwnInterviews, CanScoreInterviews, CanViewInterviewScores };
