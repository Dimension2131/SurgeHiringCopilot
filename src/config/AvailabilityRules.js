'use strict';

const { InterviewRules } = require('./InterviewRules');
const { InterviewingRoles } = require('./InterviewPermissions');
const { Roles } = require('./Roles');
const { MinutesInHour, FormatMinutesAsTime } = require('../util/TimeRanges');

const AvailabilityLimits = Object.freeze({
  MAX_WORKING_DAYS_AHEAD: 60,
  MIN_LENGTH_HOURS: 1,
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

function CanManageOwnAvailability(role) {
  return InterviewingRoles.includes(role) || role === Roles.HR_RECRUITER;
}

module.exports = { AvailabilityLimits, AvailabilityMessages, CanManageOwnAvailability };
