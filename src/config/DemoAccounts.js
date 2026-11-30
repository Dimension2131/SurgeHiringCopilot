'use strict';

const { Roles } = require('./Roles');

// The seven made-up accounts I create when DEMO_MODE=true, one for each role in the scenario.
// They all share the password from DEMO_SHARED_PASSWORD in .env, so no password is written in code.
// The demo interviewer also gets a staff profile (job role and seniority), so the "one level above the
// candidate" interviewer rule has someone to find when you try the app out.
const DemoAccounts = Object.freeze([
  { username: 'it.admin', displayName: 'IT Administrator Demo', role: Roles.IT_ADMIN },
  { username: 'project.lead', displayName: 'Project Leader Demo', role: Roles.PROJECT_LEADER },
  { username: 'hr.recruiter', displayName: 'HR Recruiter Demo', role: Roles.HR_RECRUITER },
  { username: 'interviewer.01', displayName: 'Interviewer Demo', role: Roles.INTERVIEWER, jobRoleName: 'Software Engineering', seniority: 'SENIOR' },
  { username: 'hiring.manager', displayName: 'Hiring Manager Demo', role: Roles.HIRING_MANAGER },
  { username: 'candidate.001', displayName: 'Candidate Demo', role: Roles.CANDIDATE },
  { username: 'management.viewer', displayName: 'Management Demo', role: Roles.MANAGEMENT_VIEWER },
]);

module.exports = { DemoAccounts };
