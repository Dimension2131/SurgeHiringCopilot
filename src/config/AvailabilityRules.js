'use strict';

// I keep the numbers, the wording and the permission for staff busy time here, so they can be changed in one place.
const { InterviewRules } = require('./InterviewRules');
const { InterviewingRoles } = require('./InterviewPermissions');
const { MinutesInHour, FormatMinutesAsTime } = require('../util/TimeRanges');

const AvailabilityLimits = Object.freeze({
  // I match the 60 working days that the demo seeding fills.
  MAX_WORKING_DAYS_AHEAD: 60,
  MIN_LENGTH_HOURS: 1,
  // Busy time starts on the hour and stays inside the same working hours as interviews.
  FIRST_START_HOUR: Number(InterviewRules.DAY_START_TIME.split(':')[0]),
  DAY_END_HOUR: Number(InterviewRules.DAY_END_TIME.split(':')[0]),
});

const LastStartTime = FormatMinutesAsTime((AvailabilityLimits.DAY_END_HOUR - 1) * MinutesInHour);

const AvailabilityMessages = Object.freeze({
  NOT_ALLOWED: "You don't have access to availability.",
  NEEDS_PROFILE: "Your account has no job role or level yet, so you can't be matched to interviews. Ask the IT admin to set them, then add your busy time here.",
  FIX_FIELDS: 'Please fix the highlighted fields.',
  DATE_INVALID: 'Choose a working day in the next ' + AvailabilityLimits.MAX_WORKING_DAYS_AHEAD + ' working days.',
  START_INVALID: 'Choose a start time on the hour from ' + InterviewRules.DAY_START_TIME + ' to ' + LastStartTime + '.',
  LENGTH_INVALID: 'Choose a whole number of hours that ends by ' + InterviewRules.DAY_END_TIME + '.',
  OVERLAPS_BUSY_TIME: 'You already have busy time then.',
  OVERLAPS_INTERVIEW: 'You already have an interview at that time.',
  NOT_FOUND: "That busy time doesn't exist.",
});

// I say whether a role may open the availability page. The service also checks that the person has a job role and level.
function CanManageOwnAvailability(role) {
  return InterviewingRoles.includes(role);
}

module.exports = { AvailabilityLimits, AvailabilityMessages, CanManageOwnAvailability };
