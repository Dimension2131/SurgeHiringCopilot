'use strict';

// I run the rules of the "My availability" page: staff add and remove their own busy time. Busy time is read by the
// booking code from the same table, so a person is not suggested or picked for an interview while they are busy.
const { InterviewRules } = require('../config/InterviewRules');
const { AvailabilityLimits, AvailabilityMessages, CanManageOwnAvailability } = require('../config/AvailabilityRules');
const { ListNextWorkingDates, IsWorkingDate } = require('../interviews/InterviewerSuggestion');
const { FormatCompanyDate } = require('../holidays/HolidayService');
const { MinutesInHour, ConvertTimeToMinutes, FormatMinutesAsTime, DoTimeRangesOverlap } = require('../util/TimeRanges');

const HttpStatus = Object.freeze({ OK: 200, CREATED: 201, BAD_REQUEST: 400, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409 });

// I build the answer for something I turned down.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

// I build the service. "bookingStore" lists a person's live interviews, "staffStore" tells me their job role and level.
function CreateAvailabilityService({ busyStore, bookingStore, staffStore, holidayService, getCurrentTime = () => new Date() }) {
  // I list the start times a block may have: on the hour, from the start of the working day to its last full hour.
  function ListStartOptions() {
    const options = [];
    for (let hour = AvailabilityLimits.FIRST_START_HOUR; hour < AvailabilityLimits.DAY_END_HOUR; hour += 1) {
      options.push({ startTime: FormatMinutesAsTime(hour * MinutesInHour), maxLengthHours: AvailabilityLimits.DAY_END_HOUR - hour });
    }
    return options;
  }

  // I list the days a block may be put on: today (when it is a working day) and the working days after it, 60 in all.
  function ListSelectableDates(todayDate) {
    if (IsWorkingDate(todayDate, holidayService)) {
      return [todayDate].concat(ListNextWorkingDates(todayDate, AvailabilityLimits.MAX_WORKING_DAYS_AHEAD - 1, holidayService));
    }
    return ListNextWorkingDates(todayDate, AvailabilityLimits.MAX_WORKING_DAYS_AHEAD, holidayService);
  }

  // I say whether this person can be matched to interviews: a job role and a level are what the matching needs.
  function HasJobRoleAndLevel(user) {
    const account = staffStore.FindAccountDetails(user.id);
    return Boolean(account && account.jobRole && account.seniority);
  }

  // I turn a stored block into what the page shows, with the time it ends.
  function DescribeBlock(block) {
    const endMinutes = ConvertTimeToMinutes(block.startTime) + block.durationMinutes;
    return { busyDate: block.busyDate, startTime: block.startTime, endTime: FormatMinutesAsTime(endMinutes), lengthHours: block.durationMinutes / MinutesInHour };
  }

  // I return everything the page shows: the person's upcoming blocks and the choices for a new one.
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

  // I check the three fields of a new block and name each one that is wrong. The page only offers valid choices,
  // so this is for anyone who sends a request by hand.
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

  // I say whether the person has a live interview that overlaps the wanted time.
  function HasInterviewAt(user, todayDate, wanted) {
    return bookingStore.ListBookingsForInterviewer(user.id, todayDate)
      .filter((booking) => booking.interviewDate === wanted.busyDate)
      .some((booking) => DoTimeRangesOverlap(
        { startTime: booking.startTime, durationMinutes: booking.durationMinutes || InterviewRules.INTERVIEW_DURATION_MINUTES },
        wanted
      ));
  }

  // I add one block of the person's own busy time.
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

  // I remove one of the person's own upcoming blocks. A block of the past is not shown, so it cannot be removed either.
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
