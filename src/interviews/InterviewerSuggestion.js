'use strict';

const { SeniorityLadder } = require('../config/RequestWorkflow');
const { InterviewRules, SuggestionOutcomes, SuggestionWarnings } = require('../config/InterviewRules');
const { PanelSizeLimits } = require('../config/PanelRules');
const { FindInterviewerLevel } = require('./InterviewerMatching');
const { IsCalendarDate } = require('../holidays/HolidayService');

const StartTimePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const WeekendDayNumbers = Object.freeze([0, 6]);

function AddDaysToDate(date, dayCount) {
  const moved = new Date(date + 'T00:00:00Z');
  moved.setUTCDate(moved.getUTCDate() + dayCount);
  return moved.toISOString().slice(0, 10);
}

function IsWorkingDate(date, holidayCalendar) {
  return !WeekendDayNumbers.includes(new Date(date + 'T00:00:00Z').getUTCDay()) && !holidayCalendar.IsBlockingHoliday(date);
}

function ConvertTimeToMinutes(startTime) {
  const [hours, minutes] = startTime.split(':').map(Number);
  return hours * 60 + minutes;
}

function IsClashing(booking, date, startTime) {
  if (booking.interviewDate !== date) return false;
  const wantedStart = ConvertTimeToMinutes(startTime);
  const bookedStart = ConvertTimeToMinutes(booking.startTime);
  const bookedDuration = booking.durationMinutes || InterviewRules.INTERVIEW_DURATION_MINUTES;
  return wantedStart < bookedStart + bookedDuration && bookedStart < wantedStart + InterviewRules.INTERVIEW_DURATION_MINUTES;
}

function ListFreeInterviewers(people, date, request) {
  const CountUpcomingInterviews = (interviewerId) => request.bookedInterviews
    .filter((booking) => booking.interviewerId === interviewerId && booking.interviewDate >= request.todayDate).length;
  return people
    .filter((person) => !request.leaveDays.some((leave) => leave.userId === person.id && leave.leaveDate === date))
    .filter((person) => !request.bookedInterviews.some((booking) => booking.interviewerId === person.id && IsClashing(booking, date, request.startTime)))
    .filter((person) => !(request.busyBlocks || []).some((block) => block.interviewerId === person.id && IsClashing(block, date, request.startTime)))
    .sort((first, second) => CountUpcomingInterviews(first.id) - CountUpcomingInterviews(second.id) || first.id - second.id);
}

function FindFirstFreeSlot(people, request) {
  const panelSize = request.panelSize || PanelSizeLimits.DEFAULT;
  for (let dayOffset = 0; dayOffset <= InterviewRules.SEARCH_HORIZON_DAYS; dayOffset += 1) {
    const date = AddDaysToDate(request.requestedDate, dayOffset);
    if (!IsWorkingDate(date, request.holidayCalendar)) continue;
    const free = ListFreeInterviewers(people, date, request);
    if (free.length >= panelSize) return { date, interviewer: free[0], members: free.slice(0, panelSize) };
  }
  return null;
}

function FindRequestProblems(request) {
  const fields = {};
  if (FindInterviewerLevel(request.candidateSeniority) === null) fields.candidateSeniority = 'Unknown seniority level.';
  if (!IsCalendarDate(request.requestedDate) || request.requestedDate < request.todayDate) fields.requestedDate = 'Choose today or a later date.';
  if (!StartTimePattern.test(request.startTime || '')) fields.startTime = 'Enter a time as HH:MM.';
  else {
    const startMinutes = ConvertTimeToMinutes(request.startTime);
    if (startMinutes < ConvertTimeToMinutes(InterviewRules.DAY_START_TIME)
      || startMinutes + InterviewRules.INTERVIEW_DURATION_MINUTES > ConvertTimeToMinutes(InterviewRules.DAY_END_TIME)) {
      fields.startTime = 'Choose a time within working hours, 09:00 to 17:00.';
    }
  }
  return fields;
}

function FindLastAcceptableDate(requestedDate, targetStartDate) {
  const longestWaitDate = AddDaysToDate(requestedDate, InterviewRules.LONGEST_WAIT_DAYS);
  return targetStartDate && targetStartDate < longestWaitDate ? targetStartDate : longestWaitDate;
}

function SuggestInterviewer(input) {
  const request = Object.assign({ bookedInterviews: [], leaveDays: [], targetStartDate: null }, input);
  const fields = FindRequestProblems(request);
  if (Object.keys(fields).length > 0) return { ok: false, status: 400, error: 'Please fix the highlighted fields.', fields };

  const targetPosition = SeniorityLadder.indexOf(FindInterviewerLevel(request.candidateSeniority));
  const options = SeniorityLadder.slice(targetPosition)
    .map((level) => ({ level, people: request.interviewers.filter((person) => person.seniority === level) }))
    .filter((group) => group.people.length > 0)
    .map((group, groupIndex) => ({ level: group.level, isFirstLevel: groupIndex === 0, slot: FindFirstFreeSlot(group.people, request) }));

  const lastAcceptableDate = FindLastAcceptableDate(request.requestedDate, request.targetStartDate);
  const found = options.filter((option) => option.slot);
  const chosen = found.find((option) => option.slot.date <= lastAcceptableDate)
    || found.slice().sort((first, second) => first.slot.date.localeCompare(second.slot.date))[0];
  if (!chosen) return { ok: true, outcome: SuggestionOutcomes.NOBODY, warnings: [] };

  const interviewDate = chosen.slot.date;
  let outcome = SuggestionOutcomes.ESCALATED;
  if (chosen.isFirstLevel) outcome = interviewDate === request.requestedDate ? SuggestionOutcomes.AVAILABLE : SuggestionOutcomes.WAIT;

  const warnings = [];
  if (!IsWorkingDate(request.requestedDate, request.holidayCalendar)) warnings.push(SuggestionWarnings.REQUESTED_DATE_NOT_WORKING);
  if (!request.holidayCalendar.HasHolidaysForYear(interviewDate.slice(0, 4))) warnings.push(SuggestionWarnings.NO_HOLIDAY_DATA);
  if (request.targetStartDate && interviewDate > request.targetStartDate) warnings.push(SuggestionWarnings.AFTER_TARGET_START_DATE);

  return { ok: true, outcome, interviewerId: chosen.slot.interviewer.id, interviewerIds: chosen.slot.members.map((person) => person.id), level: chosen.level, interviewDate, warnings };
}

function SuggestPanel(input) {
  const panelSize = input.panelSize || PanelSizeLimits.DEFAULT;
  for (let size = panelSize; size >= PanelSizeLimits.MINIMUM; size -= 1) {
    const suggestion = SuggestInterviewer(Object.assign({}, input, { panelSize: size }));
    if (!suggestion.ok || suggestion.outcome !== SuggestionOutcomes.NOBODY) {
      if (suggestion.ok && size < panelSize) suggestion.warnings.push(SuggestionWarnings.PANEL_SHORT);
      return suggestion;
    }
  }
  return { ok: true, outcome: SuggestionOutcomes.NOBODY, warnings: [] };
}

function ListNextWorkingDates(fromDate, dateCount, holidayCalendar) {
  const dates = [];
  for (let dayOffset = 1; dates.length < dateCount && dayOffset <= InterviewRules.SEARCH_HORIZON_DAYS; dayOffset += 1) {
    const date = AddDaysToDate(fromDate, dayOffset);
    if (IsWorkingDate(date, holidayCalendar)) dates.push(date);
  }
  return dates;
}

module.exports = { SuggestPanel, SuggestInterviewer, ListNextWorkingDates, IsClashing, AddDaysToDate, IsWorkingDate, FindFirstFreeSlot, FindRequestProblems, FindLastAcceptableDate };
