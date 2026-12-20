'use strict';

const { randomUUID } = require('node:crypto');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');
const { CalendarMethods, CalendarSettings, CalendarMessages } = require('../config/CalendarRules');
const { BookingCancelledForInterviewer, BookingStatuses } = require('../config/InterviewBookingRules');
const { FindStartMoment } = require('../email/CalendarFile');

const ForgetfulInviteStore = Object.freeze({ InsertInvite() {}, ListInvites: () => [], CloseInvite() {} });

function CreateCalendarInviteService({ inviteStore = ForgetfulInviteStore, bookingStore, messageService, getCurrentTime = () => new Date() }) {
  function IsUpcoming(interview) {
    return FindStartMoment(interview.interviewDate, interview.startTime) > getCurrentTime();
  }

  function DescribeInterview(parties) {
    return (parties.phaseName || 'interview') + ' on ' + parties.interviewDate + ' at ' + parties.startTime +
      ' Sri Lanka time, ' + parties.durationMinutes + ' minutes';
  }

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

  function ConfirmPanel(liveBookings, phasePosition) {
    const parties = bookingStore.FindBookingParties(liveBookings[0].id);
    if (!parties) return;
    ConfirmPerson(parties.candidateId, parties, phasePosition, { summaryName: parties.jobTitle,
      sentence: 'Your interview for ' + parties.jobTitle + ', ' + DescribeInterview(parties) + ', is confirmed. Please attend.' });
    const label = AnonymousLabelPrefix + parties.applicationId;
    liveBookings.forEach((booking) => ConfirmPerson(booking.interviewerId, parties, phasePosition, { summaryName: CalendarSettings.INTERVIEWER_TITLE_PREFIX + parties.applicationId,
      sentence: 'Your interview with ' + label + ', ' + DescribeInterview(parties) + ', is confirmed.' }));
  }

  function TakeCancellation(userId, applicationId, phasePosition) {
    const open = inviteStore.ListInvites(userId, applicationId, phasePosition).filter((each) => !each.isCancelled);
    open.forEach((each) => inviteStore.CloseInvite(each.id));
    const upcoming = open.filter(IsUpcoming).pop();
    return upcoming ? Object.assign({ method: CalendarMethods.CANCEL }, upcoming) : null;
  }

  function TellInterviewer(booking, applicationId, phasePosition) {
    messageService.SendMessage({ userId: booking.interviewerId, subject: BookingCancelledForInterviewer.SUBJECT,
      body: 'Your interview with ' + AnonymousLabelPrefix + applicationId + ' on ' + booking.interviewDate + ' at ' + booking.startTime +
        ' has been cancelled. You do not need to attend.',
      invite: TakeCancellation(booking.interviewerId, applicationId, phasePosition) });
  }

  function TellCandidate(parties, phasePosition, nextStep) {
    messageService.SendMessage({ userId: parties.candidateId, subject: CalendarMessages.CANCELLED_SUBJECT,
      body: 'Your interview for ' + parties.jobTitle + ', ' + DescribeInterview(parties) + ', has been cancelled. ' + nextStep,
      invite: TakeCancellation(parties.candidateId, parties.applicationId, phasePosition) });
  }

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
