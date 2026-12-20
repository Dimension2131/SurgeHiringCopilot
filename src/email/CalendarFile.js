'use strict';

const { CalendarMethods, CalendarSettings, CalendarMessages } = require('../config/CalendarRules');

const MillisecondsPerMinute = 60000;

function FormatUtcMoment(moment) {
  return moment.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function FindStartMoment(interviewDate, startTime) {
  return new Date(interviewDate + 'T' + startTime + ':00' + CalendarSettings.COMPANY_UTC_OFFSET);
}

function EscapeCalendarText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function FoldLine(line) {
  const pieces = [''];
  for (const character of line) {
    if (Buffer.byteLength(pieces[pieces.length - 1] + character) >= CalendarSettings.LINE_MAX_BYTES) pieces.push('');
    pieces[pieces.length - 1] += character;
  }
  return pieces.join('\r\n ');
}

function BuildCalendarFile({ invite, organizerEmail, attendeeEmail, createdAt = new Date() }) {
  const isCancel = invite.method === CalendarMethods.CANCEL;
  const start = FindStartMoment(invite.interviewDate, invite.startTime);
  const end = new Date(start.getTime() + invite.durationMinutes * MillisecondsPerMinute);
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:' + CalendarSettings.PRODUCT_ID, 'METHOD:' + invite.method, 'BEGIN:VEVENT',
    'UID:' + invite.uid,
    'SEQUENCE:' + (isCancel ? 1 : 0),
    'DTSTAMP:' + FormatUtcMoment(createdAt),
    'DTSTART:' + FormatUtcMoment(start),
    'DTEND:' + FormatUtcMoment(end),
    'SUMMARY:' + EscapeCalendarText(invite.summary),
    'DESCRIPTION:' + EscapeCalendarText(CalendarMessages.DESCRIPTION),
    'ORGANIZER:mailto:' + organizerEmail,
    'ATTENDEE;RSVP=FALSE:mailto:' + attendeeEmail,
    'STATUS:' + (isCancel ? 'CANCELLED' : 'CONFIRMED'),
    'END:VEVENT', 'END:VCALENDAR',
  ].map(FoldLine).join('\r\n') + '\r\n';
}

module.exports = { BuildCalendarFile, FindStartMoment };
