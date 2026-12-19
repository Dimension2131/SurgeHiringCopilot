'use strict';

const { Brand } = require('./Brand');

// I keep the values and wording of calendar invites here, so they can change in one place.
const CalendarMethods = Object.freeze({ REQUEST: 'REQUEST', CANCEL: 'CANCEL' });

// Sri Lanka has no daylight saving, so one fixed offset turns a company date and time into UTC.
const CalendarSettings = Object.freeze({
  COMPANY_UTC_OFFSET: '+05:30',
  FILE_NAME: 'interview.ics',
  INTERVIEWER_TITLE_PREFIX: 'Candidate #',
  PRODUCT_ID: Brand.calendarProductId,
  UID_DOMAIN: Brand.domain,
  LINE_MAX_BYTES: 75,
});

const CalendarMessages = Object.freeze({
  DESCRIPTION: 'Open ' + Brand.fullName + ' for details.',
  CONFIRMED_SUBJECT: 'Interview confirmed',
  RESCHEDULED_SUBJECT: 'Interview rescheduled',
  CANCELLED_SUBJECT: 'Your interview was cancelled',
  WILL_RESCHEDULE: 'HR will reschedule it, and you will be sent the new date.',
  NOT_RESCHEDULED: 'It will not be rescheduled, because the vacancy has closed.',
});

module.exports = { CalendarMethods, CalendarSettings, CalendarMessages };
