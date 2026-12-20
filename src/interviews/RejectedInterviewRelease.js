'use strict';

const { CreateCalendarInviteService } = require('./CalendarInviteService');
const { FormatCompanyDate } = require('../holidays/HolidayService');

const CompanyTimeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function CreateRejectedInterviewRelease({ bookingStore, messageService, logger, getCurrentTime = () => new Date(),
  calendarService = CreateCalendarInviteService({ bookingStore, messageService, getCurrentTime }) }) {
  function CancelUpcomingInterviews(applicationId) {
    const now = getCurrentTime();
    const currentMoment = FormatCompanyDate(now) + ' ' + CompanyTimeFormat.format(now);
    bookingStore.ListActiveBookingsForApplication(applicationId)
      .filter((booking) => booking.interviewDate + ' ' + booking.startTime > currentMoment)
      .forEach((booking) => {
        const parties = bookingStore.FindBookingParties(booking.id);
        if (!bookingStore.CancelBooking(booking.id)) return;
        calendarService.TellInterviewer(booking, applicationId, booking.phasePosition);
        if (parties) calendarService.TakeCancellation(parties.candidateId, applicationId, booking.phasePosition);
        logger.LogInfo('Interview booking ' + booking.id + ' cancelled because application ' + applicationId + ' was rejected or held.');
      });
  }

  return { CancelUpcomingInterviews };
}

module.exports = { CreateRejectedInterviewRelease };
