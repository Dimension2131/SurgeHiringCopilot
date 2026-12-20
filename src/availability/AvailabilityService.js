'use strict';

const { InterviewRules } = require('../config/InterviewRules');
const { Roles } = require('../config/Roles');
const { AvailabilityLimits, AvailabilityMessages, CanManageOwnAvailability } = require('../config/AvailabilityRules');
const { ListNextWorkingDates, IsWorkingDate } = require('../interviews/InterviewerSuggestion');
const { FormatCompanyDate } = require('../holidays/HolidayService');
const { MinutesInHour, ConvertTimeToMinutes, FormatMinutesAsTime, DoTimeRangesOverlap } = require('../util/TimeRanges');

const HttpStatus = Object.freeze({ OK: 200, CREATED: 201, BAD_REQUEST: 400, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409 });

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function CreateAvailabilityService({ busyStore, bookingStore, staffStore, holidayService, getCurrentTime = () => new Date() }) {
  function ListStartOptions() {
    const options = [];
    for (let hour = AvailabilityLimits.FIRST_START_HOUR; hour < AvailabilityLimits.DAY_END_HOUR; hour += 1) {
      options.push({ startTime: FormatMinutesAsTime(hour * MinutesInHour), maxLengthHours: AvailabilityLimits.DAY_END_HOUR - hour });
    }
    return options;
  }

  function ListSelectableDates(todayDate) {
    if (IsWorkingDate(todayDate, holidayService)) {
      return [todayDate].concat(ListNextWorkingDates(todayDate, AvailabilityLimits.MAX_WORKING_DAYS_AHEAD - 1, holidayService));
    }
    return ListNextWorkingDates(todayDate, AvailabilityLimits.MAX_WORKING_DAYS_AHEAD, holidayService);
  }

  function HasJobRoleAndLevel(user) {
    // HR recruiters hold HR chats at any level, so they need no job role or level.
    if (user.role === Roles.HR_RECRUITER) return true;
    const account = staffStore.FindAccountDetails(user.id);
    return Boolean(account && account.jobRole && account.seniority);
  }

  function DescribeBlock(block) {
    const endMinutes = ConvertTimeToMinutes(block.startTime) + block.durationMinutes;
    return { busyDate: block.busyDate, startTime: block.startTime, endTime: FormatMinutesAsTime(endMinutes), lengthHours: block.durationMinutes / MinutesInHour };
  }

  function ListMyAvailability(user) {
    if (!user || !CanManageOwnAvailability(user.role)) return Refuse(HttpStatus.FORBIDDEN, AvailabilityMessages.NOT_ALLOWED);
    const todayDate = FormatCompanyDate(getCurrentTime());
    const canAddBusyTime = HasJobRoleAndLevel(user);
    return {
      ok: true,
      status: HttpStatus.OK,
      todayDate,
      canAddBusyTime,
      notice: canAddBusyTime ? '' : AvailabilityMessages.NEEDS_PROFILE,
      selectableDates: canAddBusyTime ? ListSelectableDates(todayDate) : [],
      startOptions: canAddBusyTime ? ListStartOptions() : [],
      blocks: busyStore.ListBusyBlocksForUser(user.id, todayDate).map(DescribeBlock),
    };
  }

  function FindFieldProblems(body, todayDate) {
    const fields = {};
    const startOptions = ListStartOptions();
    if (!ListSelectableDates(todayDate).includes(body.busyDate)) fields.busyDate = AvailabilityMessages.DATE_INVALID;
    const chosenStart = startOptions.find((option) => option.startTime === body.startTime);
    if (!chosenStart) fields.startTime = AvailabilityMessages.START_INVALID;
    const longestLengthHours = chosenStart ? chosenStart.maxLengthHours : AvailabilityLimits.DAY_END_HOUR - AvailabilityLimits.FIRST_START_HOUR;
    const isWholeHours = Number.isInteger(body.lengthHours);
    if (!isWholeHours || body.lengthHours < AvailabilityLimits.MIN_LENGTH_HOURS || body.lengthHours > longestLengthHours) {
      fields.lengthHours = AvailabilityMessages.LENGTH_INVALID;
    }
    return Object.keys(fields).length > 0 ? fields : null;
  }

  function HasInterviewAt(user, todayDate, wanted) {
    return bookingStore.ListBookingsForInterviewer(user.id, todayDate)
      .filter((booking) => booking.interviewDate === wanted.busyDate)
      .some((booking) => DoTimeRangesOverlap(
        { startTime: booking.startTime, durationMinutes: booking.durationMinutes || InterviewRules.INTERVIEW_DURATION_MINUTES },
        wanted
      ));
  }

  function AddBusyBlock(user, body) {
    if (!user || !CanManageOwnAvailability(user.role)) return Refuse(HttpStatus.FORBIDDEN, AvailabilityMessages.NOT_ALLOWED);
    if (!HasJobRoleAndLevel(user)) return Refuse(HttpStatus.FORBIDDEN, AvailabilityMessages.NEEDS_PROFILE);
    const request = body || {};
    const todayDate = FormatCompanyDate(getCurrentTime());
    const fields = FindFieldProblems(request, todayDate);
    if (fields) return Refuse(HttpStatus.BAD_REQUEST, AvailabilityMessages.FIX_FIELDS, fields);

    const durationMinutes = request.lengthHours * MinutesInHour;
    const wanted = { busyDate: request.busyDate, startTime: request.startTime, durationMinutes };
    if (HasInterviewAt(user, todayDate, wanted)) return Refuse(HttpStatus.CONFLICT, AvailabilityMessages.OVERLAPS_INTERVIEW);
    const saved = busyStore.AddBusyBlockIfFree(user.id, wanted.busyDate, wanted.startTime, durationMinutes);
    if (!saved.ok) return Refuse(HttpStatus.CONFLICT, AvailabilityMessages.OVERLAPS_BUSY_TIME);
    return { ok: true, status: HttpStatus.CREATED, block: DescribeBlock({ busyDate: wanted.busyDate, startTime: wanted.startTime, durationMinutes }) };
  }

  function DeleteBusyBlock(user, busyDate, startTime) {
    if (!user || !CanManageOwnAvailability(user.role)) return Refuse(HttpStatus.FORBIDDEN, AvailabilityMessages.NOT_ALLOWED);
    const todayDate = FormatCompanyDate(getCurrentTime());
    const isUpcoming = typeof busyDate === 'string' && busyDate >= todayDate;
    if (!isUpcoming || !busyStore.DeleteBusyBlock(user.id, busyDate, startTime)) return Refuse(HttpStatus.NOT_FOUND, AvailabilityMessages.NOT_FOUND);
    return { ok: true, status: HttpStatus.OK };
  }

  return { ListMyAvailability, AddBusyBlock, DeleteBusyBlock };
}

module.exports = { CreateAvailabilityService };
