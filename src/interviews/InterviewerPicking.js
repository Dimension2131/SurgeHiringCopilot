'use strict';

const { FindInterviewerLevel } = require('./InterviewerMatching');
const { IsWorkingDate, FindFirstFreeSlot, IsClashing, FindRequestProblems } = require('./InterviewerSuggestion');
const { ChoiceUnavailableReasons } = require('../config/InterviewBookingRules');

function FindUnavailableReason(person, request, declinedIds) {
  if (declinedIds.includes(person.id)) return ChoiceUnavailableReasons.DECLINED;
  if (!IsWorkingDate(request.requestedDate, request.holidayCalendar)) return ChoiceUnavailableReasons.NOT_WORKING_DATE;
  if (request.leaveDays.some((leave) => leave.userId === person.id && leave.leaveDate === request.requestedDate)) return ChoiceUnavailableReasons.ON_LEAVE;
  const isClashing = request.bookedInterviews.some((booking) => booking.interviewerId === person.id && IsClashing(booking, request.requestedDate, request.startTime));
  if (isClashing) return ChoiceUnavailableReasons.CLASHING;
  const isBusy = (request.busyBlocks || []).some((block) => block.interviewerId === person.id && IsClashing(block, request.requestedDate, request.startTime));
  return isBusy ? ChoiceUnavailableReasons.BUSY : '';
}

function ListInterviewerChoices(input) {
  const request = Object.assign({ bookedInterviews: [], leaveDays: [], declinedIds: [] }, input);
  const fields = FindRequestProblems(request);
  if (Object.keys(fields).length > 0) return { ok: false, status: 400, error: 'Please fix the highlighted fields.', fields };

  const targetLevel = FindInterviewerLevel(request.candidateSeniority);
  const CountUpcomingInterviews = (interviewerId) => request.bookedInterviews
    .filter((booking) => booking.interviewerId === interviewerId && booking.interviewDate >= request.todayDate).length;
  const choices = request.interviewers
    .filter((person) => person.seniority === targetLevel)
    .map((person) => {
      const unavailableReason = FindUnavailableReason(person, request, request.declinedIds);
      const nextFree = request.declinedIds.includes(person.id) ? null : FindFirstFreeSlot([person], request);
      return { interviewerId: person.id, displayName: person.displayName, level: person.seniority,
        upcomingCount: CountUpcomingInterviews(person.id), nextFreeDate: nextFree ? nextFree.date : null,
        isAvailable: unavailableReason === '', unavailableReason };
    })
    .sort((first, second) => Number(second.isAvailable) - Number(first.isAvailable) || first.upcomingCount - second.upcomingCount || first.interviewerId - second.interviewerId);
  return { ok: true, targetLevel, choices };
}

module.exports = { ListInterviewerChoices, FindUnavailableReason };
