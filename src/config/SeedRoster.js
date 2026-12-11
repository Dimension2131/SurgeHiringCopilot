'use strict';

const { Roles } = require('./Roles');

// These are the fifteen made-up interviewers I seed: first name, last name, a short code for the job role
// (SE or QA) and seniority. Every seniority level appears in both job roles, so the "one level above"
// rule always has someone to find.
const People = [
  ['Nimal', 'Perera', 'SE', 'INTERN'], ['Kavindi', 'Silva', 'SE', 'JUNIOR'], ['Arjun', 'Kumar', 'SE', 'JUNIOR'], ['Tharushi', 'Fernando', 'SE', 'SENIOR'],
  ['Ravi', 'Chandran', 'SE', 'SENIOR'], ['Ishara', 'Bandara', 'SE', 'LEAD'], ['Meera', 'Nadarajah', 'SE', 'LEAD'], ['Dilan', 'Jayasuriya', 'SE', 'JUNIOR'],
  ['Sanduni', 'Wickrama', 'QA', 'INTERN'], ['Kiran', 'Selvam', 'QA', 'JUNIOR'], ['Amaya', 'Gunasekara', 'QA', 'JUNIOR'], ['Farhan', 'Nizar', 'QA', 'SENIOR'],
  ['Priya', 'Ratnam', 'QA', 'SENIOR'], ['Chamod', 'Herath', 'QA', 'LEAD'], ['Nadia', 'Marikar', 'QA', 'SENIOR'],
];
// I use the short codes above to look up the full job role names, which must match DefaultJobRoles.js.
const JobRoleNames = { SE: 'Software Engineering', QA: 'Quality Assurance' };

// I turn each person into an account like the demo ones: the username is firstname.lastname and the role
// is always INTERVIEWER.
const SeedRoster = Object.freeze(People.map(([firstName, lastName, jobRole, seniority]) => ({
  username: (firstName + '.' + lastName).toLowerCase(), firstName, lastName, displayName: firstName + ' ' + lastName,
  role: Roles.INTERVIEWER, jobRoleName: JobRoleNames[jobRole], seniority,
})));

module.exports = { SeedRoster };
