'use strict';

// These are the job roles the dropdown starts with. A job role is the kind of work someone does, like
// Software Engineering or UI/UX Design. It is not the same as the sign-in "roles" in Roles.js, which decide
// what a person may do in this app. I only add these when there are no job roles yet, and HR can add more
// from the Job roles page, so this list is just a starting point.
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
