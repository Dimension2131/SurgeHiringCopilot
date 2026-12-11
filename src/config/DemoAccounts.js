'use strict';

const { Roles } = require('./Roles');

// These are the seven made-up accounts I create when DEMO_MODE=true, one for each role in the scenario.
// They all share the password from DEMO_SHARED_PASSWORD in .env, so no password is written in code.
// The Project Leader, the interviewer and the hiring manager also get a staff profile (job role and
// seniority), so the "one level above the candidate" interviewer rule has someone to find when I try the
// app out.
const DemoAccounts = Object.freeze([
  { username: 'it.admin', firstName: 'Ruwan', lastName: 'Dias', displayName: 'IT Administrator Demo', role: Roles.IT_ADMIN },
  { username: 'project.lead', firstName: 'Anjali', lastName: 'Mendis', displayName: 'Project Leader Demo', role: Roles.PROJECT_LEADER, jobRoleName: 'Project Management', seniority: 'LEAD' },
  { username: 'hr.recruiter', firstName: 'Shalini', lastName: 'Peris', displayName: 'HR Recruiter Demo', role: Roles.HR_RECRUITER },
  { username: 'interviewer.01', firstName: 'Kasun', lastName: 'Rajapaksa', displayName: 'Interviewer Demo', role: Roles.INTERVIEWER, jobRoleName: 'Software Engineering', seniority: 'SENIOR' },
  { username: 'hiring.manager', firstName: 'Devika', lastName: 'Amarasinghe', displayName: 'Hiring Manager Demo', role: Roles.HIRING_MANAGER, jobRoleName: 'Software Engineering', seniority: 'LEAD' },
  { username: 'candidate.001', displayName: 'Candidate Demo', role: Roles.CANDIDATE },
  { username: 'management.viewer', firstName: 'Suresh', lastName: 'Pillai', displayName: 'Management Demo', role: Roles.MANAGEMENT_VIEWER },
]);

module.exports = { DemoAccounts };
