'use strict';

// I work out who HR may pick by hand for one interview. Only people of the level the system suggests first are
// listed: same job role (the caller passes in only those people) and the level one above the candidate. Each person is
// shown with their load and their next free date, and anyone who cannot take the requested date and time is marked
// unavailable with the reason. Nothing here reads the database, so the rules stay testable.
const { FindInterviewerLevel } = require('./InterviewerMatching');
const { IsWorkingDate, FindFirstFreeSlot, IsClashing, FindRequestProblems } = require('./InterviewerSuggestion');
const { ChoiceUnavailableReasons } = require('../config/InterviewBookingRules');

// I give the reason one person cannot take the date and time, or an empty text when they can.
function FindUnavailableReason(person, request, declinedIds) {
  if (declinedIds.includes(person.id)) return ChoiceUnavailableReasons.DECLINED;
  if (!IsWorkingDate(request.requestedDate, request.holidayCalendar)) return ChoiceUnavailableReasons.NOT_WORKING_DATE;
  if (request.leaveDays.some((leave) => leave.userId === person.id && leave.leaveDate === request.requestedDate)) return ChoiceUnavailableReasons.ON_LEAVE;
  const isClashing = request.bookedInterviews.some((booking) => booking.interviewerId === person.id && IsClashing(booking, request.requestedDate, request.startTime));
  if (isClashing) return ChoiceUnavailableReasons.CLASHING;
  const isBusy = (request.busyBlocks || []).some((block) => block.interviewerId === person.id && IsClashing(block, request.requestedDate, request.startTime));
  return isBusy ? ChoiceUnavailableReasons.BUSY : '';
}

// I list the people HR may pick, available ones first, then the least loaded, then the oldest account. If the request
// is wrong I return the field problems instead, the same way the suggestion does.
function ListInterviewerChoices(input) {
  const request = Object.assign({ bookedInterviews: [], leaveDays: [], declinedIds: [] }, input);
  const fields = FindRequestProblems(request);
  if (Object.keys(fields).length > 0) return { ok: false, status: 400, error: 'Please fix the highlighted fields.', fields };

  const targetLevel = FindInterviewerLevel(request.candidateSeniority);
  // I count only interviews still to come, so long-serving people are not treated as busy for past work.
  const CountUpcomingInterviews = (interviewerId) => request.bookedInterviews
    .filter((booking) => booking.interviewerId === interviewerId && booking.interviewDate >= request.todayDate).length;
  const choices = request.interviewers
    .filter((person) => person.seniority === targetLevel)
    .map((person) => {
      const unavailableReason = FindUnavailableReason(person, request, request.declinedIds);
      // Someone who declined this phase is never booked for it, so they have no next free date.
      const nextFree = request.declinedIds.includes(person.id) ? null : FindFirstFreeSlot([person], request);
      return { interviewerId: person.id, displayName: person.displayName, level: person.seniority,
        upcomingCount: CountUpcomingInterviews(person.id), nextFreeDate: nextFree ? nextFree.date : null,
        isAvailable: unavailableReason === '', unavailableReason };
    })
    .sort((first, second) => Number(second.isAvailable) - Number(first.isAvailable) || first.upcomingCount - second.upcomingCount || first.interviewerId - second.interviewerId);
  return { ok: true, targetLevel, choices };
}

module.exports = { ListInterviewerChoices, FindUnavailableReason };
