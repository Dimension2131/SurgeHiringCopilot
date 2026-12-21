'use strict';

const { InterviewerDeactivated } = require('../config/InterviewBookingRules');
const { BookingStatuses, BookingLimits, BulkStartTimes, BulkMessages, PanelMessages, ChoiceMessages, ChoiceUnavailableReasons, SuggestionOutcomeMessages, SuggestionWarningMessages } = require('../config/InterviewBookingRules');
const { InterviewRules, SuggestionOutcomes } = require('../config/InterviewRules');
const { CanBookInterviews, CanRespondToInterviews, CanViewOwnInterviews } = require('../config/InterviewPermissions');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { RequestStatuses, InterviewerKinds } = require('../config/RequestWorkflow');
const { SuggestPanel, IsClashing, IsWorkingDate } = require('./InterviewerSuggestion');
const { PanelSizeLimits } = require('../config/PanelRules');
const { FindSuggestedPanelSize } = require('../requests/PanelSizes');
const { ListInterviewerChoices, FindUnavailableReason } = require('./InterviewerPicking');
const { FindInterviewerLevel } = require('./InterviewerMatching');
const { ProposeBulkSlot } = require('./BulkPlanning');
const { IsCalendarDate } = require('../holidays/HolidayService');
const { FormatCompanyDate } = require('../holidays/HolidayService');
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');
const { PhaseProgressMessages } = require('../config/PhaseProgressRules');
const { DescribeUnfinishedPhases } = require('./PhaseProgressService');
const { CreateCalendarInviteService } = require('./CalendarInviteService');
const { CalendarMessages } = require('../config/CalendarRules');

const NoAccessMessage = "You don't have access to that.";
const ChangedMessage = 'The suggestion changed while you were looking, so nothing was booked. Ask for a new suggestion.';
const HrChatOnePersonMessage = 'An HR chat is held by one HR recruiter.';

function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function ReadMemberIds(list, singleId) {
  const ids = Array.isArray(list) ? list : [singleId];
  const isValid = ids.length >= PanelSizeLimits.MINIMUM && ids.length <= PanelSizeLimits.MAXIMUM
    && ids.every(IsPositiveInteger) && new Set(ids).size === ids.length;
  return isValid ? ids : null;
}

function IsPanelSize(value) {
  return Number.isInteger(value) && value >= PanelSizeLimits.MINIMUM && value <= PanelSizeLimits.MAXIMUM;
}

function IsPanelReady(liveBookings) {
  return liveBookings.length > 0 && liveBookings.length >= liveBookings[0].panelSize
    && liveBookings.every((booking) => booking.status === BookingStatuses.ACCEPTED);
}

function CreateInterviewBookingService({ bookingStore, progressService, interviewerStore, leaveStore, busyStore = { ListBusyBlocksFrom: () => [] }, holidayService, logger, messageService = { SendMessage() {} }, findHeldApplicationIds = () => [], getCurrentTime = () => new Date(),
  calendarService = CreateCalendarInviteService({ bookingStore, messageService, getCurrentTime }) }) {
  function FindTodayDate() {
    return FormatCompanyDate(getCurrentTime());
  }

  function ConfirmIfPanelReady(applicationId, phasePosition) {
    const liveBookings = bookingStore.ListLiveBookingsForPhase(applicationId, phasePosition);
    if (IsPanelReady(liveBookings)) calendarService.ConfirmPanel(liveBookings, phasePosition);
  }

  function AddAnonymousLabel(row) {
    return Object.assign({}, row, { label: AnonymousLabelPrefix + row.applicationId });
  }

  function FindIdProblems(body) {
    const fields = {};
    if (!IsPositiveInteger(body.applicationId)) fields.applicationId = 'Choose an application.';
    if (!IsPositiveInteger(body.phasePosition)) fields.phasePosition = 'Choose an interview phase.';
    return fields;
  }

  // The HR chat is booked with an HR recruiter. HR staff have no job role or level, so each one is offered at the level the
  // candidate needs, and the existing matching, availability and clash rules work unchanged.
  function ListPool(context, phasePosition) {
    const phase = bookingStore.FindTemplatePhase(context.templateId, phasePosition);
    if (phase && phase.interviewerKind === InterviewerKinds.HR_RECRUITER && typeof interviewerStore.ListHrRecruiters === 'function') {
      const level = FindInterviewerLevel(context.seniority);
      return interviewerStore.ListHrRecruiters().map((person) => Object.assign({}, person, { seniority: level }));
    }
    return interviewerStore.ListByJobRole(context.jobRoleId);
  }

  function IsHrChat(phase) {
    return Boolean(phase) && phase.interviewerKind === InterviewerKinds.HR_RECRUITER;
  }

  function FindHrPanelProblem(phase, memberIds) {
    return IsHrChat(phase) && memberIds.length !== PanelSizeLimits.MINIMUM ? HrChatOnePersonMessage : '';
  }

  // HR recruiters do not accept or decline their own chats, so an HR chat is accepted as soon as it is booked.
  function AcceptHrChat(applicationId, phasePosition, bookingIds, interviewerIds) {
    const context = bookingStore.FindBookingContext(applicationId);
    const phase = context ? bookingStore.FindTemplatePhase(context.templateId, phasePosition) : null;
    if (!IsHrChat(phase)) return;
    bookingIds.forEach((bookingId, index) => bookingStore.RespondToBooking(bookingId, interviewerIds[index], BookingStatuses.ACCEPTED, null));
    ConfirmIfPanelReady(applicationId, phasePosition);
  }

  function FindBookablePhase(applicationId, phasePosition, isForExistingPanel = false) {
    const context = bookingStore.FindBookingContext(applicationId);
    if (!context) return Refuse(404, 'That application was not found.');
    if (context.applicationStatus !== ApplicationStatuses.SHORTLISTED || context.requestStatus !== RequestStatuses.VACANCY_OPEN) {
      return Refuse(409, 'Only a shortlisted application on an open vacancy can be booked.');
    }
    const phase = bookingStore.FindTemplatePhase(context.templateId, phasePosition);
    if (!phase) return Refuse(404, 'That interview phase was not found.');
    if (phase.interviewerKind !== InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL && phase.interviewerKind !== InterviewerKinds.HR_RECRUITER) {
      return Refuse(409, 'That phase is not run by an interviewer or an HR recruiter, so it needs no booking.');
    }
    if (!isForExistingPanel && bookingStore.ListActiveBookingsForApplication(applicationId).some((booking) => booking.phasePosition === phasePosition)) {
      return Refuse(409, 'That phase already has a live booking. Cancel it first.');
    }
    const earlierUnfinished = progressService.FindUnfinishedPhases(applicationId, phase.position) || [];
    if (earlierUnfinished.length > 0) return Refuse(409, PhaseProgressMessages.EARLIER_PREFIX + DescribeUnfinishedPhases(earlierUnfinished) + '.');
    return { ok: true, context, phase };
  }

  function WorkOutSuggestion(applicationId, phasePosition, context, body, panelSize) {
    const declinedIds = bookingStore.ListDeclinedInterviewerIds(applicationId, phasePosition);
    const todayDate = FindTodayDate();
    const interviewers = ListPool(context, phasePosition).filter((person) => !declinedIds.includes(person.id));
    const suggestion = SuggestPanel({
      interviewers,
      panelSize,
      candidateSeniority: context.seniority,
      requestedDate: body.requestedDate,
      startTime: body.startTime,
      todayDate,
      holidayCalendar: holidayService,
      bookedInterviews: bookingStore.ListActiveBookingsFrom(todayDate),
      leaveDays: leaveStore.ListLeaveDaysFrom(todayDate), busyBlocks: busyStore.ListBusyBlocksFrom(todayDate),
      targetStartDate: context.targetStartDate,
    });
    return { suggestion, interviewers };
  }

  function DescribeSuggestion(suggestion, interviewers, startTime, panelSize) {
    const notes = [SuggestionOutcomeMessages[suggestion.outcome]]
      .concat(suggestion.warnings.map((warning) => SuggestionWarningMessages[warning]))
      .filter(Boolean);
    if (suggestion.outcome === SuggestionOutcomes.NOBODY) return { outcome: suggestion.outcome, notes };
    const members = suggestion.interviewerIds.map((id) => ({ interviewerId: id, interviewerName: interviewers.find((person) => person.id === id).displayName }));
    return {
      outcome: suggestion.outcome,
      interviewerId: members[0].interviewerId,
      interviewerName: members[0].interviewerName,
      members,
      panelSize,
      availableSize: members.length,
      level: suggestion.level,
      interviewDate: suggestion.interviewDate,
      startTime,
      durationMinutes: InterviewRules.INTERVIEW_DURATION_MINUTES,
      notes,
    };
  }

  function SuggestBooking(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const idProblems = FindIdProblems(input);
    if (Object.keys(idProblems).length > 0) return Refuse(400, 'Please fix the highlighted fields.', idProblems);
    if (input.panelSize !== undefined && !IsPanelSize(input.panelSize)) return Refuse(400, 'Please fix the highlighted fields.', { panelSize: PanelMessages.CHOOSE_SIZE });
    const found = FindBookablePhase(input.applicationId, input.phasePosition);
    if (!found.ok) return found;
    const suggestedPanelSize = IsHrChat(found.phase) ? PanelSizeLimits.MINIMUM : FindSuggestedPanelSize(found.context.panelSizes, input.phasePosition);
    const panelSize = IsHrChat(found.phase) ? PanelSizeLimits.MINIMUM : (input.panelSize === undefined ? suggestedPanelSize : input.panelSize);
    const { suggestion, interviewers } = WorkOutSuggestion(input.applicationId, input.phasePosition, found.context, input, panelSize);
    if (!suggestion.ok) return Refuse(suggestion.status, suggestion.error, suggestion.fields);
    return { ok: true, status: 200, suggestedPanelSize, suggestion: DescribeSuggestion(suggestion, interviewers, input.startTime, panelSize) };
  }

  function BookInterview(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const fields = FindIdProblems(input);
    const expectedIds = ReadMemberIds(input.expectedInterviewerIds, input.expectedInterviewerId);
    if (!expectedIds) fields.expectedInterviewerIds = 'Ask for a suggestion first.';
    if (typeof input.expectedDate !== 'string') fields.expectedDate = 'Ask for a suggestion first.';
    if (Object.keys(fields).length > 0) return Refuse(400, 'Please fix the highlighted fields.', fields);

    return bookingStore.RunAsOneUnit(() => {
      const found = FindBookablePhase(input.applicationId, input.phasePosition);
      if (!found.ok) return found;
      const hrProblem = FindHrPanelProblem(found.phase, expectedIds);
      if (hrProblem) return Refuse(400, hrProblem);
      const { suggestion } = WorkOutSuggestion(input.applicationId, input.phasePosition, found.context, input, expectedIds.length);
      if (!suggestion.ok) return Refuse(suggestion.status, suggestion.error, suggestion.fields);
      if (suggestion.outcome === SuggestionOutcomes.NOBODY) return Refuse(409, SuggestionOutcomeMessages.NOBODY);
      const isSamePanel = suggestion.interviewerIds.length === expectedIds.length && expectedIds.every((id) => suggestion.interviewerIds.includes(id));
      if (!isSamePanel || suggestion.interviewDate !== input.expectedDate) return Refuse(409, ChangedMessage);
      return SavePanel(user, input, suggestion.interviewerIds, suggestion.interviewDate);
    });
  }

  function SaveBooking(user, input, interviewerId, interviewDate, panelSize = PanelSizeLimits.DEFAULT) {
    const clashesWithCandidate = bookingStore.ListActiveBookingsForApplication(input.applicationId)
      .filter((booking) => booking.phasePosition !== input.phasePosition)
      .some((booking) => IsClashing(booking, interviewDate, input.startTime));
    if (clashesWithCandidate) return Refuse(409, 'This candidate already has another interview at that time.');
    const saved = bookingStore.InsertBooking({
      applicationId: input.applicationId,
      phasePosition: input.phasePosition,
      interviewerId,
      interviewDate,
      startTime: input.startTime,
      durationMinutes: InterviewRules.INTERVIEW_DURATION_MINUTES,
      bookedBy: user.id,
      panelSize,
    });
    if (!saved.ok) return Refuse(409, 'That interviewer is already booked at that time.');
    logger.LogInfo('Interview booking ' + saved.bookingId + ' created by user ' + user.id + '.');
    return { ok: true, status: 201, bookingId: saved.bookingId };
  }

  function SavePanel(user, input, interviewerIds, interviewDate) {
    const bookingIds = [];
    for (const interviewerId of interviewerIds) {
      const saved = SaveBooking(user, input, interviewerId, interviewDate, interviewerIds.length);
      if (!saved.ok) return saved;
      bookingIds.push(saved.bookingId);
    }
    AcceptHrChat(input.applicationId, input.phasePosition, bookingIds, interviewerIds);
    return { ok: true, status: 201, bookingId: bookingIds[0], bookingIds };
  }

  function WorkOutChoices(applicationId, phasePosition, context, body) {
    const todayDate = FindTodayDate();
    return ListInterviewerChoices({
      interviewers: ListPool(context, phasePosition),
      candidateSeniority: context.seniority,
      requestedDate: body.requestedDate,
      startTime: body.startTime,
      todayDate,
      holidayCalendar: holidayService,
      bookedInterviews: bookingStore.ListActiveBookingsFrom(todayDate),
      leaveDays: leaveStore.ListLeaveDaysFrom(todayDate), busyBlocks: busyStore.ListBusyBlocksFrom(todayDate),
      declinedIds: bookingStore.ListDeclinedInterviewerIds(applicationId, phasePosition),
    });
  }

  function FindPanelWithOpenSeat(user, input) {
    const panel = FindLivePanel(user, input);
    if (!panel.ok) return panel;
    const slot = panel.liveBookings[0];
    if (panel.liveBookings.length >= slot.panelSize) return Refuse(409, PanelMessages.NO_OPEN_SEAT);
    return { ok: true, context: panel.context, requestedDate: slot.interviewDate, startTime: slot.startTime };
  }

  function ListChoices(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const idProblems = FindIdProblems(input);
    if (Object.keys(idProblems).length > 0) return Refuse(400, 'Please fix the highlighted fields.', idProblems);
    const isForReplacement = input.isForReplacement === true;
    const found = isForReplacement ? FindPanelWithOpenSeat(user, input) : FindBookablePhase(input.applicationId, input.phasePosition);
    if (!found.ok) return found;
    const slotInput = isForReplacement ? { requestedDate: found.requestedDate, startTime: found.startTime } : input;
    const result = WorkOutChoices(input.applicationId, input.phasePosition, found.context, slotInput);
    if (!result.ok) return Refuse(result.status, result.error, result.fields);
    return { ok: true, status: 200, suggestedPanelSize: IsHrChat(found.phase) ? PanelSizeLimits.MINIMUM : FindSuggestedPanelSize(found.context.panelSizes, input.phasePosition), targetLevel: result.targetLevel, durationMinutes: InterviewRules.INTERVIEW_DURATION_MINUTES, choices: result.choices };
  }

  function BookChosenInterviewer(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const fields = FindIdProblems(input);
    const memberIds = ReadMemberIds(input.interviewerIds, input.interviewerId);
    if (!memberIds) fields.interviewerIds = Array.isArray(input.interviewerIds) ? PanelMessages.CHOOSE_MEMBERS : ChoiceMessages.CHOOSE_INTERVIEWER;
    if (Object.keys(fields).length > 0) return Refuse(400, 'Please fix the highlighted fields.', fields);

    return bookingStore.RunAsOneUnit(() => {
      const found = FindBookablePhase(input.applicationId, input.phasePosition);
      if (!found.ok) return found;
      const hrProblem = FindHrPanelProblem(found.phase, memberIds);
      if (hrProblem) return Refuse(400, hrProblem);
      const result = WorkOutChoices(input.applicationId, input.phasePosition, found.context, input);
      if (!result.ok) return Refuse(result.status, result.error, result.fields);
      for (const memberId of memberIds) {
        const chosen = result.choices.find((choice) => choice.interviewerId === memberId);
        if (!chosen) return Refuse(409, ChoiceMessages.NOT_QUALIFIED);
        if (!chosen.isAvailable) return Refuse(409, chosen.unavailableReason + ' ' + ChoiceMessages.NO_LONGER_FREE);
      }
      return SavePanel(user, input, memberIds, input.requestedDate);
    });
  }

  function FindBulkProblems(input) {
    const fields = {};
    if (!IsPositiveInteger(input.requestId)) fields.requestId = BulkMessages.CHOOSE_VACANCY;
    if (!IsPositiveInteger(input.phasePosition)) fields.phasePosition = 'Choose an interview phase.';
    const dates = input.workingDates;
    if (!Array.isArray(dates) || dates.length < 1 || dates.length > BookingLimits.BULK_MAX_DATES
      || !dates.every((date) => IsCalendarDate(date))) fields.workingDates = BulkMessages.CHOOSE_DATES;
    return fields;
  }

  function FindBulkPhase(applicationId, input) {
    if (!IsPositiveInteger(applicationId)) return Refuse(400, BulkMessages.CHOOSE_CANDIDATES);
    const found = FindBookablePhase(applicationId, input.phasePosition);
    if (found.ok && found.context.requestId !== input.requestId) return Refuse(409, BulkMessages.WRONG_VACANCY);
    return found;
  }

  function WorkOutBulkSlot(applicationId, input, context, plannedBookings, panelSize) {
    const todayDate = FindTodayDate();
    const declinedIds = bookingStore.ListDeclinedInterviewerIds(applicationId, input.phasePosition);
    const interviewers = ListPool(context, input.phasePosition).filter((person) => !declinedIds.includes(person.id));
    const slot = ProposeBulkSlot({
      interviewers,
      panelSize,
      candidateSeniority: context.seniority,
      workingDates: input.workingDates,
      todayDate,
      holidayCalendar: holidayService,
      bookedInterviews: bookingStore.ListActiveBookingsFrom(todayDate).concat(plannedBookings),
      leaveDays: leaveStore.ListLeaveDaysFrom(todayDate), busyBlocks: busyStore.ListBusyBlocksFrom(todayDate),
      targetStartDate: context.targetStartDate,
      candidateBookings: bookingStore.ListActiveBookingsForApplication(applicationId),
    });
    return { slot, interviewers };
  }

  function PlanBulkBookings(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const fields = FindBulkProblems(input);
    const ids = Array.isArray(input.applicationIds) ? Array.from(new Set(input.applicationIds)) : [];
    if (ids.length < 1 || ids.length > BookingLimits.BULK_MAX_CANDIDATES) fields.applicationIds = BulkMessages.CHOOSE_CANDIDATES;
    if (input.panelSize !== undefined && !IsPanelSize(input.panelSize)) fields.panelSize = PanelMessages.CHOOSE_SIZE;
    if (!fields.workingDates && input.workingDates.some((date) => date <= FindTodayDate() || !IsWorkingDate(date, holidayService))) {
      fields.workingDates = BulkMessages.CHOOSE_DATES;
    }
    if (Object.keys(fields).length > 0) return Refuse(400, Object.values(fields)[0], fields);

    const planned = [];
    const plannedBookings = [];
    const unplaced = [];
    ids.forEach((applicationId) => {
      const label = AnonymousLabelPrefix + applicationId;
      const found = FindBulkPhase(applicationId, input);
      if (!found.ok) return unplaced.push({ applicationId, label, reason: found.error });
      const panelSize = IsHrChat(found.phase) ? PanelSizeLimits.MINIMUM
        : (input.panelSize === undefined ? FindSuggestedPanelSize(found.context.panelSizes, input.phasePosition) : input.panelSize);
      const { slot, interviewers } = WorkOutBulkSlot(applicationId, input, found.context, plannedBookings, panelSize);
      if (!slot.ok) return unplaced.push({ applicationId, label, reason: slot.reason });
      slot.interviewerIds.forEach((interviewerId) => plannedBookings.push({ interviewerId, interviewDate: slot.interviewDate,
        startTime: slot.startTime, durationMinutes: InterviewRules.INTERVIEW_DURATION_MINUTES }));
      return planned.push({ applicationId, label, panelSize: slot.interviewerIds.length, interviewerIds: slot.interviewerIds,
        interviewerNames: slot.interviewerIds.map((interviewerId) => interviewers.find((person) => person.id === interviewerId).displayName),
        interviewDate: slot.interviewDate, startTime: slot.startTime, durationMinutes: InterviewRules.INTERVIEW_DURATION_MINUTES,
        note: slot.isHigherLevel ? BulkMessages.HIGHER_LEVEL : '' });
    });
    return { ok: true, status: 200, planned, unplaced };
  }

  function FindPlannedMemberProblem(item, memberId, input, context) {
    const todayDate = FindTodayDate();
    const person = ListPool(context, input.phasePosition).find((each) => each.id === memberId);
    if (!person) return ChoiceMessages.NOT_QUALIFIED;
    const declinedIds = bookingStore.ListDeclinedInterviewerIds(item.applicationId, input.phasePosition);
    if (declinedIds.includes(person.id)) return ChoiceUnavailableReasons.DECLINED;
    return FindUnavailableReason(person, { requestedDate: item.interviewDate, startTime: item.startTime,
      holidayCalendar: holidayService, leaveDays: leaveStore.ListLeaveDaysFrom(todayDate), busyBlocks: busyStore.ListBusyBlocksFrom(todayDate),
      bookedInterviews: bookingStore.ListActiveBookingsFrom(todayDate) }, declinedIds);
  }

  function FindPlannedProblem(item, memberIds, input, context) {
    const todayDate = FindTodayDate();
    if (!input.workingDates.includes(item.interviewDate) || !BulkStartTimes.includes(item.startTime)
      || item.interviewDate <= todayDate) return BulkMessages.SLOT_NOT_PLANNABLE;
    const isPanel = memberIds.length > PanelSizeLimits.DEFAULT;
    for (const memberId of memberIds) {
      const reason = FindPlannedMemberProblem(item, memberId, input, context);
      if (reason) return isPanel ? BulkMessages.CHANGED : reason;
    }
    const levels = new Set(memberIds.map((memberId) => ListPool(context, input.phasePosition).find((each) => each.id === memberId).seniority));
    if (levels.size > 1) return BulkMessages.CHANGED;
    const [level] = levels;
    if (level === FindInterviewerLevel(context.seniority)) return '';
    const { slot } = WorkOutBulkSlot(item.applicationId, input, context, [], memberIds.length);
    return slot.ok && slot.level === level ? '' : BulkMessages.CHANGED;
  }

  function ConfirmBulkBookings(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const fields = FindBulkProblems(input);
    const items = input.bookings;
    if (!Array.isArray(items) || items.length < 1 || items.length > BookingLimits.BULK_MAX_CANDIDATES
      || !items.every((item) => item && IsPositiveInteger(item.applicationId))) fields.bookings = BulkMessages.NOTHING_TO_BOOK;
    if (Object.keys(fields).length > 0) return Refuse(400, Object.values(fields)[0], fields);

    const results = items.map((item) => {
      const outcome = bookingStore.RunAsOneUnit(() => {
        const found = FindBulkPhase(item.applicationId, input);
        if (!found.ok) return found;
        const memberIds = ReadMemberIds(item.interviewerIds, item.interviewerId);
        if (!memberIds) return Refuse(400, PanelMessages.CHOOSE_MEMBERS);
        const hrProblem = FindHrPanelProblem(found.phase, memberIds);
        if (hrProblem) return Refuse(400, hrProblem);
        const problem = FindPlannedProblem(item, memberIds, input, found.context);
        if (problem) return Refuse(409, problem);
        return SavePanel(user, { applicationId: item.applicationId, phasePosition: input.phasePosition, startTime: item.startTime },
          memberIds, item.interviewDate);
      });
      return { applicationId: item.applicationId, label: AnonymousLabelPrefix + item.applicationId, isBooked: outcome.ok, error: outcome.ok ? '' : outcome.error };
    });
    return { ok: true, status: 200, results };
  }

  function FindLivePanel(user, input) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const fields = FindIdProblems(input);
    if (Object.keys(fields).length > 0) return Refuse(400, 'Please fix the highlighted fields.', fields);
    const found = FindBookablePhase(input.applicationId, input.phasePosition, true);
    if (!found.ok) return found;
    const liveBookings = bookingStore.ListLiveBookingsForPhase(input.applicationId, input.phasePosition);
    if (liveBookings.length === 0) return Refuse(409, PanelMessages.NO_PANEL);
    return { ok: true, context: found.context, liveBookings };
  }

  function ReplacePanelMember(user, body) {
    const input = body || {};
    if (CanBookInterviews(user.role) && !IsPositiveInteger(input.interviewerId)) {
      return Refuse(400, 'Please fix the highlighted fields.', { interviewerId: ChoiceMessages.CHOOSE_INTERVIEWER });
    }
    return bookingStore.RunAsOneUnit(() => {
      const panel = FindLivePanel(user, input);
      if (!panel.ok) return panel;
      const slot = panel.liveBookings[0];
      if (panel.liveBookings.length >= slot.panelSize) return Refuse(409, PanelMessages.NO_OPEN_SEAT);
      const result = WorkOutChoices(input.applicationId, input.phasePosition, panel.context, { requestedDate: slot.interviewDate, startTime: slot.startTime });
      if (!result.ok) return Refuse(result.status, result.error, result.fields);
      const chosen = result.choices.find((choice) => choice.interviewerId === input.interviewerId);
      if (!chosen) return Refuse(409, ChoiceMessages.NOT_QUALIFIED);
      if (!chosen.isAvailable) return Refuse(409, chosen.unavailableReason + ' ' + ChoiceMessages.NO_LONGER_FREE);
      return SaveBooking(user, { applicationId: input.applicationId, phasePosition: input.phasePosition, startTime: slot.startTime },
        chosen.interviewerId, slot.interviewDate, slot.panelSize);
    });
  }

  function ShrinkPanel(user, body) {
    const input = body || {};
    return bookingStore.RunAsOneUnit(() => {
      const panel = FindLivePanel(user, input);
      if (!panel.ok) return panel;
      const { liveBookings } = panel;
      const panelSize = liveBookings[0].panelSize;
      if (panelSize <= PanelSizeLimits.MINIMUM) return Refuse(409, PanelMessages.KEEP_ONE);
      if (input.bookingId === undefined) {
        if (liveBookings.length >= panelSize) return Refuse(409, PanelMessages.NO_OPEN_SEAT);
      } else {
        const member = IsPositiveInteger(input.bookingId) ? liveBookings.find((booking) => booking.id === input.bookingId) : null;
        if (!member) return Refuse(404, PanelMessages.NOT_IN_PANEL);
        if (liveBookings.length < 2) return Refuse(409, PanelMessages.KEEP_ONE);
        bookingStore.CancelBooking(member.id);
        calendarService.TellInterviewer(member, input.applicationId, input.phasePosition);
      }
      bookingStore.SetPanelSize(input.applicationId, input.phasePosition, panelSize - 1);
      ConfirmIfPanelReady(input.applicationId, input.phasePosition);
      logger.LogInfo('Panel of application ' + input.applicationId + ' phase ' + input.phasePosition + ' made smaller by user ' + user.id + '.');
      return { ok: true, status: 200 };
    });
  }

  function CancelBooking(user, bookingId) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const existing = IsPositiveInteger(bookingId) ? bookingStore.FindBookingById(bookingId) : null;
    if (!existing) return Refuse(404, 'That booking was not found.');
    const liveBookings = bookingStore.ListLiveBookingsForPhase(existing.applicationId, existing.phasePosition);
    const wasVisibleToCandidate = IsPanelReady(liveBookings);
    const calendarParties = bookingStore.FindBookingParties(bookingId);
    if (!bookingStore.CancelBooking(bookingId)) return Refuse(409, 'That booking can no longer be cancelled.');
    liveBookings.forEach((member) => {
      if (member.id !== bookingId || wasVisibleToCandidate) calendarService.TellInterviewer(member, existing.applicationId, existing.phasePosition);
    });
    bookingStore.CancelLiveBookingsForPhase(existing.applicationId, existing.phasePosition);
    if (wasVisibleToCandidate) calendarService.TellCandidate(calendarParties, existing.phasePosition, CalendarMessages.WILL_RESCHEDULE);
    logger.LogInfo('Interview booking ' + bookingId + ' cancelled by user ' + user.id + '.');
    return { ok: true, status: 200 };
  }

  function AnswerBooking(user, bookingId, newStatus, declineReason) {
    if (!CanRespondToInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const booking = IsPositiveInteger(bookingId) ? bookingStore.FindBookingById(bookingId) : null;
    if (!booking || booking.interviewerId !== user.id) return Refuse(404, 'That booking was not found.');
    if (booking.interviewDate < FindTodayDate()) return Refuse(409, 'That interview date has passed.');
    const trimmedReason = String(declineReason || '').trim();
    if (trimmedReason.length > BookingLimits.DECLINE_REASON_MAX_CHARACTERS) {
      return Refuse(400, 'Keep the reason to ' + BookingLimits.DECLINE_REASON_MAX_CHARACTERS + ' characters or fewer.');
    }
    const savedReason = newStatus === BookingStatuses.DECLINED && trimmedReason ? trimmedReason : null;
    if (!bookingStore.RespondToBooking(bookingId, user.id, newStatus, savedReason)) {
      return Refuse(409, 'That booking was already answered or cancelled.');
    }
    logger.LogInfo('Interview booking ' + bookingId + ' set to ' + newStatus + ' by user ' + user.id + '.');
    if (newStatus === BookingStatuses.ACCEPTED) ConfirmIfPanelReady(booking.applicationId, booking.phasePosition);
    return { ok: true, status: 200 };
  }

  function AcceptBooking(user, bookingId) {
    return AnswerBooking(user, bookingId, BookingStatuses.ACCEPTED, null);
  }

  function DeclineBooking(user, bookingId, declineReason) {
    return AnswerBooking(user, bookingId, BookingStatuses.DECLINED, declineReason);
  }

  function ListBookablePhasesForHr(user) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    // An HR chat marked completed before HR chats could be booked has no booking, but it is not waiting to be booked.
    const IsStillToDo = (row) => row.interviewerKind !== InterviewerKinds.HR_RECRUITER || typeof progressService.IsPhaseDone !== 'function'
      || !progressService.IsPhaseDone(row.applicationId, row.phasePosition);
    const phases = bookingStore.ListBookablePhases().filter(IsStillToDo).map((row) => {
      const earlierUnfinished = progressService.FindUnfinishedPhases(row.applicationId, row.phasePosition) || [];
      const { panelSizes, ...rest } = row;
      return Object.assign(AddAnonymousLabel(rest), { waitingFor: DescribeUnfinishedPhases(earlierUnfinished), suggestedPanelSize: row.interviewerKind === InterviewerKinds.HR_RECRUITER ? PanelSizeLimits.MINIMUM : FindSuggestedPanelSize(panelSizes, row.phasePosition) });
    });
    return { ok: true, status: 200, phases };
  }

  function ListBookingsForHr(user) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    return { ok: true, status: 200, bookings: bookingStore.ListBookingsForHr().map(AddAnonymousLabel) };
  }

  function ListBookingsForInterviewer(user) {
    if (!CanRespondToInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const bookings = bookingStore.ListBookingsForInterviewer(user.id, FindTodayDate()).map(AddAnonymousLabel);
    return { ok: true, status: 200, bookings };
  }

  function ListInterviewsForCandidate(user) {
    if (!CanViewOwnInterviews(user.role)) return Refuse(403, NoAccessMessage);
    return { ok: true, status: 200, interviews: bookingStore.ListBookingsForCandidate(user.id, FindTodayDate(), findHeldApplicationIds(user.id)) };
  }

  // The person's account was deactivated: free their upcoming seats so HR can pick replacements.
  function ReleaseInterviewerBookings(person) {
    const upcoming = bookingStore.ListBookingsForInterviewer(person.id, FindTodayDate());
    const released = bookingStore.RunAsOneUnit(() => upcoming.map((booking) => {
      const liveBefore = bookingStore.ListLiveBookingsForPhase(booking.applicationId, booking.phasePosition);
      const member = liveBefore.find((each) => each.id === booking.bookingId);
      if (!member) return null;
      const wasVisibleToCandidate = IsPanelReady(liveBefore);
      const parties = bookingStore.FindBookingParties(booking.bookingId);
      const bookedBy = bookingStore.FindBookedBy(booking.bookingId);
      if (!bookingStore.ReleaseBooking(booking.bookingId, InterviewerDeactivated.REASON)) return null;
      return { booking, member, wasVisibleToCandidate, parties, bookedBy };
    }).filter(Boolean));
    released.forEach(({ booking, member, wasVisibleToCandidate, parties, bookedBy }) => {
      try {
        calendarService.TellInterviewer(member, booking.applicationId, booking.phasePosition);
        if (wasVisibleToCandidate && parties) calendarService.TellCandidate(parties, booking.phasePosition, InterviewerDeactivated.CANDIDATE_NEXT_STEP);
        if (bookedBy) {
          messageService.SendMessage({ userId: bookedBy, subject: InterviewerDeactivated.HR_SUBJECT,
            body: person.displayName + ' was deactivated, so their seat for ' + AnonymousLabelPrefix + booking.applicationId + ' (' + (booking.phaseName || 'interview') + ') on ' +
              booking.interviewDate + ' at ' + booking.startTime + ' was released. Open Interviews and choose a replacement.' });
        }
      } catch (error) {
        logger.LogWarn('Could not send a notice after releasing booking ' + booking.bookingId + ': ' + error.message);
      }
      logger.LogInfo('Interview booking ' + booking.bookingId + ' released because user ' + person.id + ' was deactivated.');
    });
    return released.length;
  }

  // Covers accounts deactivated before this existed: their upcoming seats are freed once, when the server starts.
  function ReleaseBookingsOfDeactivatedInterviewers() {
    return bookingStore.ListDeactivatedInterviewersWithUpcoming(FindTodayDate())
      .reduce((total, person) => total + ReleaseInterviewerBookings(person), 0);
  }

  return { ReleaseInterviewerBookings, ReleaseBookingsOfDeactivatedInterviewers, ListInterviewsForCandidate, SuggestBooking, BookInterview, ListChoices, BookChosenInterviewer, PlanBulkBookings, ConfirmBulkBookings, ReplacePanelMember, ShrinkPanel, CancelBooking, AcceptBooking, DeclineBooking, ListBookablePhasesForHr, ListBookingsForHr, ListBookingsForInterviewer };
}

module.exports = { CreateInterviewBookingService };
