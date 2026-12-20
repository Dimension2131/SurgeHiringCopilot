'use strict';

const { PanelSizeLimits } = require('../config/PanelRules');
const { SuggestInterviewer, IsClashing, FindLastAcceptableDate } = require('./InterviewerSuggestion');
const { SuggestionOutcomes } = require('../config/InterviewRules');
const { BulkStartTimes, BulkMessages } = require('../config/InterviewBookingRules');

function LimitCalendarToDate(holidayCalendar, onlyDate) {
  return {
    IsBlockingHoliday: (date) => date !== onlyDate || holidayCalendar.IsBlockingHoliday(date),
    HasHolidaysForYear: (year) => holidayCalendar.HasHolidaysForYear(year),
  };
}

function IsRightLevelFreeSoon(request, firstDate) {
  const lastAcceptableDate = FindLastAcceptableDate(firstDate, request.targetStartDate);
  return BulkStartTimes.some((startTime) => {
    const suggestion = SuggestInterviewer(Object.assign({}, request, { requestedDate: firstDate, startTime }));
    return (suggestion.outcome === SuggestionOutcomes.AVAILABLE || suggestion.outcome === SuggestionOutcomes.WAIT)
      && suggestion.interviewDate <= lastAcceptableDate;
  });
}

function DescribeMissingSlot(panelSize, singleMessage, panelMessage) {
  return panelSize > PanelSizeLimits.DEFAULT ? panelMessage.replace('{size}', String(panelSize)) : singleMessage;
}

function ProposeBulkSlot(request) {
  const dates = request.workingDates.slice().sort();
  let higher = null;
  for (const date of dates) {
    for (const startTime of BulkStartTimes) {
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
