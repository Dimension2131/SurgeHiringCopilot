'use strict';

// I find one candidate's slot for bulk planning, using the normal suggestion rule on the days HR chose. A panel is
// never made smaller here: the slot must have the whole panel free at one level, or the candidate is not placed.
// Nothing here reads the database, so the rule stays testable.
const { PanelSizeLimits } = require('../config/PanelRules');
const { SuggestInterviewer, IsClashing, FindLastAcceptableDate } = require('./InterviewerSuggestion');
const { SuggestionOutcomes } = require('../config/InterviewRules');
const { BulkStartTimes, BulkMessages } = require('../config/InterviewBookingRules');

// I make a calendar on which only one date can be worked, so the suggestion cannot drift to another day.
function LimitCalendarToDate(holidayCalendar, onlyDate) {
  return {
    IsBlockingHoliday: (date) => date !== onlyDate || holidayCalendar.IsBlockingHoliday(date),
    HasHolidaysForYear: (year) => holidayCalendar.HasHolidaysForYear(year),
  };
}

// I say whether the right level could still take this interview within the normal wait, on any day at all.
function IsRightLevelFreeSoon(request, firstDate) {
  const lastAcceptableDate = FindLastAcceptableDate(firstDate, request.targetStartDate);
  return BulkStartTimes.some((startTime) => {
    const suggestion = SuggestInterviewer(Object.assign({}, request, { requestedDate: firstDate, startTime }));
    return (suggestion.outcome === SuggestionOutcomes.AVAILABLE || suggestion.outcome === SuggestionOutcomes.WAIT)
      && suggestion.interviewDate <= lastAcceptableDate;
  });
}

// I say why nobody could be found: for a panel I name its size, because "nobody" would be wrong when some people are free.
function DescribeMissingSlot(panelSize, singleMessage, panelMessage) {
  return panelSize > PanelSizeLimits.DEFAULT ? panelMessage.replace('{size}', String(panelSize)) : singleMessage;
}

// I take the earliest chosen day and time at the right level with the whole panel free. A higher level is used only
// when the right level cannot field the panel within the normal wait; otherwise I say that more days are needed.
function ProposeBulkSlot(request) {
  const dates = request.workingDates.slice().sort();
  let higher = null;
  for (const date of dates) {
    for (const startTime of BulkStartTimes) {
      // The candidate cannot be in two interviews at once.
      if (request.candidateBookings.some((booking) => IsClashing(booking, date, startTime))) continue;
      const suggestion = SuggestInterviewer(Object.assign({}, request, {
        requestedDate: date, startTime, holidayCalendar: LimitCalendarToDate(request.holidayCalendar, date) }));
      if (!suggestion.ok || suggestion.outcome === SuggestionOutcomes.NOBODY) continue;
      const slot = { ok: true, interviewerIds: suggestion.interviewerIds, level: suggestion.level, interviewDate: date, startTime,
        isHigherLevel: suggestion.outcome === SuggestionOutcomes.ESCALATED };
      if (!slot.isHigherLevel) return slot;
      higher = higher || slot;
    }
  }
  const panelSize = request.panelSize || PanelSizeLimits.DEFAULT;
  if (!higher) return { ok: false, reason: DescribeMissingSlot(panelSize, BulkMessages.NO_SLOT, BulkMessages.PANEL_NO_SLOT) };
  return IsRightLevelFreeSoon(request, dates[0])
    ? { ok: false, reason: DescribeMissingSlot(panelSize, BulkMessages.WAIT_FOR_LEVEL, BulkMessages.PANEL_WAIT_FOR_LEVEL) } : higher;
}

module.exports = { ProposeBulkSlot };
