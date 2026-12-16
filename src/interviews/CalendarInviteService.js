'use strict';

// I decide who gets an "Interview confirmed" message with a calendar invite, and who gets a cancellation.
const { randomUUID } = require('node:crypto');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');
const { CalendarMethods, CalendarSettings, CalendarMessages } = require('../config/CalendarRules');
const { BookingCancelledForInterviewer, BookingStatuses } = require('../config/InterviewBookingRules');
const { FindStartMoment } = require('../email/CalendarFile');

// I remember nothing. Tests of booking rules use this when they have no invite table.
const ForgetfulInviteStore = Object.freeze({ InsertInvite() {}, ListInvites: () => [], CloseInvite() {} });

function CreateCalendarInviteService({ inviteStore = ForgetfulInviteStore, bookingStore, messageService, getCurrentTime = () => new Date() }) {
  // I say whether an interview has not started yet.
  function IsUpcoming(interview) {
    return FindStartMoment(interview.interviewDate, interview.startTime) > getCurrentTime();
  }

  // I describe one interview for a message. I never name the interviewer.
  function DescribeInterview(parties) {
    return (parties.phaseName || 'interview') + ' on ' + parties.interviewDate + ' at ' + parties.startTime +
      ' Sri Lanka time, ' + parties.durationMinutes + ' minutes';
  }

  // I send one person their confirmation, unless they already hold an invite for exactly this date and time.
  function ConfirmPerson(userId, parties, phasePosition, { summaryName, sentence }) {
    const earlier = inviteStore.ListInvites(userId, parties.applicationId, phasePosition);
    if (earlier.some((each) => !each.isCancelled && each.interviewDate === parties.interviewDate && each.startTime === parties.startTime)) return;
    const invite = { userId, applicationId: parties.applicationId, phasePosition, uid: randomUUID() + '@' + CalendarSettings.UID_DOMAIN,
      summary: 'Interview: ' + summaryName + ' (' + (parties.phaseName || 'interview') + ')',
      interviewDate: parties.interviewDate, startTime: parties.startTime, durationMinutes: parties.durationMinutes };
    inviteStore.InsertInvite(invite);
    messageService.SendMessage({ userId, body: sentence,
      subject: earlier.some((each) => each.isCancelled) ? CalendarMessages.RESCHEDULED_SUBJECT : CalendarMessages.CONFIRMED_SUBJECT,
      invite: Object.assign({ method: CalendarMethods.REQUEST }, invite) });
  }

  // I am called once every seat of a panel is accepted. The candidate and each member are told together.
  function ConfirmPanel(liveBookings, phasePosition) {
    const parties = bookingStore.FindBookingParties(liveBookings[0].id);
    if (!parties) return;
    ConfirmPerson(parties.candidateId, parties, phasePosition, { summaryName: parties.jobTitle,
      sentence: 'Your interview for ' + parties.jobTitle + ', ' + DescribeInterview(parties) + ', is confirmed. Please attend.' });
    const label = AnonymousLabelPrefix + parties.applicationId;
    liveBookings.forEach((booking) => ConfirmPerson(booking.interviewerId, parties, phasePosition, { summaryName: CalendarSettings.INTERVIEWER_TITLE_PREFIX + parties.applicationId,
      sentence: 'Your interview with ' + label + ', ' + DescribeInterview(parties) + ', is confirmed.' }));
  }

  // I close a person's open invites for one phase and return the cancellation to attach, or null if there is none to
  // send. A meeting that has already started is closed without one, so nobody is told a past interview is off.
  function TakeCancellation(userId, applicationId, phasePosition) {
    const open = inviteStore.ListInvites(userId, applicationId, phasePosition).filter((each) => !each.isCancelled);
    open.forEach((each) => inviteStore.CloseInvite(each.id));
    const upcoming = open.filter(IsUpcoming).pop();
    return upcoming ? Object.assign({ method: CalendarMethods.CANCEL }, upcoming) : null;
  }

  // I tell an interviewer their interview is off, without naming the candidate.
  function TellInterviewer(booking, applicationId, phasePosition) {
    messageService.SendMessage({ userId: booking.interviewerId, subject: BookingCancelledForInterviewer.SUBJECT,
      body: 'Your interview with ' + AnonymousLabelPrefix + applicationId + ' on ' + booking.interviewDate + ' at ' + booking.startTime +
        ' has been cancelled. You do not need to attend.',
      invite: TakeCancellation(booking.interviewerId, applicationId, phasePosition) });
  }

  // I tell a candidate that a confirmed date is off, and whether a new one will follow.
  function TellCandidate(parties, phasePosition, nextStep) {
    messageService.SendMessage({ userId: parties.candidateId, subject: CalendarMessages.CANCELLED_SUBJECT,
      body: 'Your interview for ' + parties.jobTitle + ', ' + DescribeInterview(parties) + ', has been cancelled. ' + nextStep,
      invite: TakeCancellation(parties.candidateId, parties.applicationId, phasePosition) });
  }

  // I must run before a closing vacancy's bookings are cancelled. Every upcoming interviewer is told, and a candidate
  // is told only if the date had been confirmed to them (their whole panel had accepted).
  function AnnounceVacancyClosure(requestId) {
    const panels = new Map();
    bookingStore.ListActiveBookingsForRequest(requestId).filter(IsUpcoming).forEach((booking) => {
      const key = booking.applicationId + ':' + booking.phasePosition;
      panels.set(key, (panels.get(key) || []).concat(booking));
    });
    panels.forEach((members) => {
      const { id, applicationId, phasePosition, panelSize } = members[0];
      const isConfirmed = members.length >= panelSize && members.every((each) => each.status === BookingStatuses.ACCEPTED);
      members.forEach((member) => TellInterviewer(member, applicationId, phasePosition));
      if (isConfirmed) TellCandidate(bookingStore.FindBookingParties(id), phasePosition, CalendarMessages.NOT_RESCHEDULED);
    });
  }

  return { ConfirmPanel, TakeCancellation, TellInterviewer, TellCandidate, AnnounceVacancyClosure };
}

module.exports = { CreateCalendarInviteService };
