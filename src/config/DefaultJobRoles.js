'use strict';

// The job roles the dropdown starts with. A job role is the kind of work someone does, like Software
// Engineering or Design. It is different from the sign-in "roles" in Roles.js (those decide what a person
// may do in this app). These are only added when there are no job roles yet, and HR or an IT administrator
// can add more from the Job roles page, so this list is just a starting point.
const DefaultJobRoles = Object.freeze([
  'Software Engineering',
  'Quality Assurance',
  'Data and AI',
  'DevOps and Infrastructure',
  'UI/UX Design',
  'Project Management',
  'Business Analysis',
]);

module.exports = { DefaultJobRoles };
