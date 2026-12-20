'use strict';

const { Roles } = require('./Roles');

// These are the made-up accounts I create when DEMO_MODE=true for signing in and trying the app. They
// all share the password from DEMO_SHARED_PASSWORD in .env, so no password is written in code. The Project
// Leader also gets a staff profile, because they are Project Management's Project Lead.
const DemoAccounts = Object.freeze([
  { username: 'it.admin', firstName: 'Ruwan', lastName: 'Dias', displayName: 'IT Administrator Demo', role: Roles.IT_ADMIN },
  { username: 'project.lead', firstName: 'Anjali', lastName: 'Mendis', displayName: 'Project Leader Demo', role: Roles.PROJECT_LEADER, jobRoleName: 'Project Management', seniority: 'LEAD' },
  { username: 'hr.recruiter', firstName: 'Shalini', lastName: 'Peris', displayName: 'HR Recruiter Demo', role: Roles.HR_RECRUITER },
  { username: 'hr.recruiter.02', firstName: 'Kasuni', lastName: 'Rajapaksa', displayName: 'HR Recruiter Demo 2', role: Roles.HR_RECRUITER },
  { username: 'hr.recruiter.03', firstName: 'Dilan', lastName: 'Wickremasinghe', displayName: 'HR Recruiter Demo 3', role: Roles.HR_RECRUITER },
  { username: 'hr.recruiter.04', firstName: 'Nilushi', lastName: 'Gunatilleke', displayName: 'HR Recruiter Demo 4', role: Roles.HR_RECRUITER },
  { username: 'hr.recruiter.05', firstName: 'Tariq', lastName: 'Mohideen', displayName: 'HR Recruiter Demo 5', role: Roles.HR_RECRUITER },
  { username: 'candidate.001', displayName: 'Candidate Demo', role: Roles.CANDIDATE },
  { username: 'management.viewer', firstName: 'Suresh', lastName: 'Pillai', displayName: 'Management Demo', role: Roles.MANAGEMENT_VIEWER },
]);

module.exports = { DemoAccounts };
