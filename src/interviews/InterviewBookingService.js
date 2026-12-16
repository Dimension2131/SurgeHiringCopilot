'use strict';

// I run interview booking: HR asks for a suggestion and books it, and the suggested interviewer accepts or
// declines. HR either confirms the system's suggestion or picks one qualified person by hand from the list I give
// (same job role, the level the suggestion starts at, free at the chosen date and time). I work everything out again on
// the server every time, so what HR confirms is what is saved and a list that has gone stale is refused. HR can also
// plan one phase for many candidates at once; each of those bookings is re-checked and saved on its own. A phase can be
// run by a panel: one booking per member, all at one date and time, saved together or not at all; each member answers
// on their own, and the candidate sees the date only when no seat is empty and every member has accepted. A phase can only be booked once every earlier phase of the template is finished.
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

// I say whether a value is a whole number above zero. I use it for every id that arrives from a browser.
function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

// I use one response shape for the expected failures.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

// I read a list of people for a panel. A single id is read as a panel of one, so the old one-person requests still work.
// I return null unless there are 1 to 4 different whole numbers above zero.
function ReadMemberIds(list, singleId) {
  const ids = Array.isArray(list) ? list : [singleId];
  const isValid = ids.length >= PanelSizeLimits.MINIMUM && ids.length <= PanelSizeLimits.MAXIMUM
    && ids.every(IsPositiveInteger) && new Set(ids).size === ids.length;
  return isValid ? ids : null;
}

// I say whether a value is a panel size HR may ask for.
function IsPanelSize(value) {
  return Number.isInteger(value) && value >= PanelSizeLimits.MINIMUM && value <= PanelSizeLimits.MAXIMUM;
}

// I say whether a panel is ready: it has members, no seat is empty, and every member has accepted.
function IsPanelReady(liveBookings) {
  return liveBookings.length > 0 && liveBookings.length >= liveBookings[0].panelSize
    && liveBookings.every((booking) => booking.status === BookingStatuses.ACCEPTED);
}

function CreateInterviewBookingService({ bookingStore, progressService, interviewerStore, leaveStore, busyStore = { ListBusyBlocksFrom: () => [] }, holidayService, logger, messageService = { SendMessage() {} }, findHeldApplicationIds = () => [], getCurrentTime = () => new Date(),
  calendarService = CreateCalendarInviteService({ bookingStore, messageService, getCurrentTime }) }) {
  // I work out today's date in Sri Lanka.
  function FindTodayDate() {
    return FormatCompanyDate(getCurrentTime());
  }

  // I confirm the date to the candidate and the panel as soon as the whole panel has accepted, and not before.
  function ConfirmIfPanelReady(applicationId, phasePosition) {
    const liveBookings = bookingStore.ListLiveBookingsForPhase(applicationId, phasePosition);
    if (IsPanelReady(liveBookings)) calendarService.ConfirmPanel(liveBookings, phasePosition);
  }

  // I put the neutral label in place of a candidate name, because interviewers never see names here.
  function AddAnonymousLabel(row) {
    return Object.assign({}, row, { label: AnonymousLabelPrefix + row.applicationId });
  }

  // I check the two ids that say which application phase is being booked.
  function FindIdProblems(body) {
    const fields = {};
    if (!IsPositiveInteger(body.applicationId)) fields.applicationId = 'Choose an application.';
    if (!IsPositiveInteger(body.phasePosition)) fields.phasePosition = 'Choose an interview phase.';
    return fields;
  }

  // I check that this application phase can be booked at all, and return what the suggestion needs to know. A panel that
  // is already live is refused, unless I am asked about a replacement or a removal on that panel (isForExistingPanel).
  function FindBookablePhase(applicationId, phasePosition, isForExistingPanel = false) {
    const context = bookingStore.FindBookingContext(applicationId);
    if (!context) return Refuse(404, 'That application was not found.');
    if (context.applicationStatus !== ApplicationStatuses.SHORTLISTED || context.requestStatus !== RequestStatuses.VACANCY_OPEN) {
      return Refuse(409, 'Only a shortlisted application on an open vacancy can be booked.');
    }
    const phase = bookingStore.FindTemplatePhase(context.templateId, phasePosition);
    if (!phase) return Refuse(404, 'That interview phase was not found.');
    if (phase.interviewerKind !== InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL) {
      return Refuse(409, 'That phase is not run by an interviewer, so it needs no booking.');
    }
    if (!isForExistingPanel && bookingStore.ListActiveBookingsForApplication(applicationId).some((booking) => booking.phasePosition === phasePosition)) {
      return Refuse(409, 'That phase already has a live booking. Cancel it first.');
    }
    // A later phase cannot be booked before an earlier one is finished, so the interviews happen in template order.
    const earlierUnfinished = progressService.FindUnfinishedPhases(applicationId, phase.position) || [];
    if (earlierUnfinished.length > 0) return Refuse(409, PhaseProgressMessages.EARLIER_PREFIX + DescribeUnfinishedPhases(earlierUnfinished) + '.');
    return { ok: true, context, phase };
  }

  // I ask the suggestion rules for an interviewer, leaving out everyone who already declined this phase.
  function WorkOutSuggestion(applicationId, phasePosition, context, body, panelSize) {
    const declinedIds = bookingStore.ListDeclinedInterviewerIds(applicationId, phasePosition);
    const todayDate = FindTodayDate();
    const interviewers = interviewerStore.ListByJobRole(context.jobRoleId).filter((person) => !declinedIds.includes(person.id));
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

  // I turn a suggestion into what the page shows: the person's name and plain-English notes.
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

  // I give HR the suggestion for one application phase. Nothing is saved.
  function SuggestBooking(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const idProblems = FindIdProblems(input);
    if (Object.keys(idProblems).length > 0) return Refuse(400, 'Please fix the highlighted fields.', idProblems);
    if (input.panelSize !== undefined && !IsPanelSize(input.panelSize)) return Refuse(400, 'Please fix the highlighted fields.', { panelSize: PanelMessages.CHOOSE_SIZE });
    const found = FindBookablePhase(input.applicationId, input.phasePosition);
    if (!found.ok) return found;
    const suggestedPanelSize = FindSuggestedPanelSize(found.context.panelSizes, input.phasePosition);
    const panelSize = input.panelSize === undefined ? suggestedPanelSize : input.panelSize;
    const { suggestion, interviewers } = WorkOutSuggestion(input.applicationId, input.phasePosition, found.context, input, panelSize);
    if (!suggestion.ok) return Refuse(suggestion.status, suggestion.error, suggestion.fields);
    return { ok: true, status: 200, suggestedPanelSize, suggestion: DescribeSuggestion(suggestion, interviewers, input.startTime, panelSize) };
  }

  // I save the booking HR confirmed, but only if the suggestion is still exactly what HR saw. I check and save
  // in one unit, so two HR users can never book the same person for the same hour.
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
      const { suggestion } = WorkOutSuggestion(input.applicationId, input.phasePosition, found.context, input, expectedIds.length);
      if (!suggestion.ok) return Refuse(suggestion.status, suggestion.error, suggestion.fields);
      if (suggestion.outcome === SuggestionOutcomes.NOBODY) return Refuse(409, SuggestionOutcomeMessages.NOBODY);
      // The panel HR saw must still be exactly the panel I would suggest now: the same people, on the same date.
      const isSamePanel = suggestion.interviewerIds.length === expectedIds.length && expectedIds.every((id) => suggestion.interviewerIds.includes(id));
      if (!isSamePanel || suggestion.interviewDate !== input.expectedDate) return Refuse(409, ChangedMessage);
      return SavePanel(user, input, suggestion.interviewerIds, suggestion.interviewDate);
    });
  }

  // I save one booking after the checks both ways of booking share: the candidate cannot be in two interviews at
  // once, even for different phases, and the database refuses a second booking for the same interviewer and hour.
  // I must be called inside RunAsOneUnit, after the phase and the interviewer have been checked.
  function SaveBooking(user, input, interviewerId, interviewDate, panelSize = PanelSizeLimits.DEFAULT) {
    // The other members of this same panel share the slot on purpose, so only interviews of other phases can clash.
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

  // I save every member of a panel, one booking each, all at the same date and time. I must be called inside RunAsOneUnit,
  // so a refusal for any one member undoes the others and nobody is left half booked.
  function SavePanel(user, input, interviewerIds, interviewDate) {
    const bookingIds = [];
    for (const interviewerId of interviewerIds) {
      const saved = SaveBooking(user, input, interviewerId, interviewDate, interviewerIds.length);
      if (!saved.ok) return saved;
      bookingIds.push(saved.bookingId);
    }
    return { ok: true, status: 201, bookingId: bookingIds[0], bookingIds };
  }

  // I work out the people HR may pick for one application phase on the chosen date and time.
  function WorkOutChoices(applicationId, phasePosition, context, body) {
    const todayDate = FindTodayDate();
    return ListInterviewerChoices({
      interviewers: interviewerStore.ListByJobRole(context.jobRoleId),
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

  // I find the live panel that has an empty seat and say which date and time a replacement must take. I refuse when
  // the phase has no live panel or every seat is filled, so the page never offers a replacement the booking would refuse.
  function FindPanelWithOpenSeat(user, input) {
    const panel = FindLivePanel(user, input);
    if (!panel.ok) return panel;
    const slot = panel.liveBookings[0];
    if (panel.liveBookings.length >= slot.panelSize) return Refuse(409, PanelMessages.NO_OPEN_SEAT);
    return { ok: true, context: panel.context, requestedDate: slot.interviewDate, startTime: slot.startTime };
  }

  // I give HR the list of people they may pick by hand, each with load, next free date and, when they cannot take
  // the chosen date and time, the reason. Nothing is saved. With isForReplacement I answer for the empty seat of a live
  // panel instead, always at that panel's own date and time, because a replacement joins the panel where it already is.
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
    return { ok: true, status: 200, suggestedPanelSize: FindSuggestedPanelSize(found.context.panelSizes, input.phasePosition), targetLevel: result.targetLevel, durationMinutes: InterviewRules.INTERVIEW_DURATION_MINUTES, choices: result.choices };
  }

  // I book the person HR picked, on exactly the date and time HR chose. I run every check again inside one unit
  // (the phase, the level, leave, holidays, clashes, declines), so a list that went stale a moment ago is refused
  // and nothing is saved. A person who is not in the list is refused too, so the id cannot be forged.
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

  // I check the vacancy, phase and days that both bulk steps need.
  function FindBulkProblems(input) {
    const fields = {};
    if (!IsPositiveInteger(input.requestId)) fields.requestId = BulkMessages.CHOOSE_VACANCY;
    if (!IsPositiveInteger(input.phasePosition)) fields.phasePosition = 'Choose an interview phase.';
    const dates = input.workingDates;
    if (!Array.isArray(dates) || dates.length < 1 || dates.length > BookingLimits.BULK_MAX_DATES
      || !dates.every((date) => IsCalendarDate(date))) fields.workingDates = BulkMessages.CHOOSE_DATES;
    return fields;
  }

  // I check that one candidate belongs to the chosen vacancy and can be booked for the phase.
  function FindBulkPhase(applicationId, input) {
    if (!IsPositiveInteger(applicationId)) return Refuse(400, BulkMessages.CHOOSE_CANDIDATES);
    const found = FindBookablePhase(applicationId, input.phasePosition);
    if (found.ok && found.context.requestId !== input.requestId) return Refuse(409, BulkMessages.WRONG_VACANCY);
    return found;
  }

  // I propose one candidate's slot for a panel of the given size. Interviews planned earlier in the same run count as
  // booked, one for each member.
  function WorkOutBulkSlot(applicationId, input, context, plannedBookings, panelSize) {
    const todayDate = FindTodayDate();
    const declinedIds = bookingStore.ListDeclinedInterviewerIds(applicationId, input.phasePosition);
    const interviewers = interviewerStore.ListByJobRole(context.jobRoleId).filter((person) => !declinedIds.includes(person.id));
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

  // I show HR a slot and a whole panel per chosen candidate, and why any candidate could not be placed. Nothing is
  // saved. The panel size is the one HR chose for the run, or the one the requisition suggests. A panel is never made
  // smaller: if the whole panel cannot be free at once, the candidate is listed as not placed.
  function PlanBulkBookings(user, body) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const input = body || {};
    const fields = FindBulkProblems(input);
    const ids = Array.isArray(input.applicationIds) ? Array.from(new Set(input.applicationIds)) : [];
    if (ids.length < 1 || ids.length > BookingLimits.BULK_MAX_CANDIDATES) fields.applicationIds = BulkMessages.CHOOSE_CANDIDATES;
    if (input.panelSize !== undefined && !IsPanelSize(input.panelSize)) fields.panelSize = PanelMessages.CHOOSE_SIZE;
    // I start from tomorrow, so the plan never proposes an hour that has already passed today.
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
      const panelSize = input.panelSize === undefined ? FindSuggestedPanelSize(found.context.panelSizes, input.phasePosition) : input.panelSize;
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

  // I say why one planned member can no longer take the slot, or give an empty text. A different person now being the
  // least loaded does not make it invalid; leave, a clash, a decline or a level that is no longer justified does.
  function FindPlannedMemberProblem(item, memberId, input, context) {
    const todayDate = FindTodayDate();
    const person = interviewerStore.ListByJobRole(context.jobRoleId).find((each) => each.id === memberId);
    if (!person) return ChoiceMessages.NOT_QUALIFIED;
    const declinedIds = bookingStore.ListDeclinedInterviewerIds(item.applicationId, input.phasePosition);
    if (declinedIds.includes(person.id)) return ChoiceUnavailableReasons.DECLINED;
    return FindUnavailableReason(person, { requestedDate: item.interviewDate, startTime: item.startTime,
      holidayCalendar: holidayService, leaveDays: leaveStore.ListLeaveDaysFrom(todayDate), busyBlocks: busyStore.ListBusyBlocksFrom(todayDate),
      bookedInterviews: bookingStore.ListActiveBookingsFrom(todayDate) }, declinedIds);
  }

  // I say why one planned panel is no longer valid, or give an empty text. Every member must still be free, all members
  // must be at one level, and a level above the right one must still be justified. For a panel of one HR is told the
  // exact reason; for a bigger panel the plan is simply refused as changed and HR plans again, never with a swap.
  function FindPlannedProblem(item, memberIds, input, context) {
    const todayDate = FindTodayDate();
    if (!input.workingDates.includes(item.interviewDate) || !BulkStartTimes.includes(item.startTime)
      || item.interviewDate <= todayDate) return BulkMessages.SLOT_NOT_PLANNABLE;
    const isPanel = memberIds.length > PanelSizeLimits.DEFAULT;
    for (const memberId of memberIds) {
      const reason = FindPlannedMemberProblem(item, memberId, input, context);
      if (reason) return isPanel ? BulkMessages.CHANGED : reason;
    }
    const levels = new Set(memberIds.map((memberId) => interviewerStore.ListByJobRole(context.jobRoleId).find((each) => each.id === memberId).seniority));
    if (levels.size > 1) return BulkMessages.CHANGED;
    const [level] = levels;
    if (level === FindInterviewerLevel(context.seniority)) return '';
    const { slot } = WorkOutBulkSlot(item.applicationId, input, context, [], memberIds.length);
    return slot.ok && slot.level === level ? '' : BulkMessages.CHANGED;
  }

  // I book a confirmed plan one candidate at a time, each in its own unit, so one refusal undoes nothing else.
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
        const problem = FindPlannedProblem(item, memberIds, input, found.context);
        if (problem) return Refuse(409, problem);
        // The whole panel is saved together, so one refusal for any member books nobody for this candidate.
        return SavePanel(user, { applicationId: item.applicationId, phasePosition: input.phasePosition, startTime: item.startTime },
          memberIds, item.interviewDate);
      });
      return { applicationId: item.applicationId, label: AnonymousLabelPrefix + item.applicationId, isBooked: outcome.ok, error: outcome.ok ? '' : outcome.error };
    });
    return { ok: true, status: 200, results };
  }

  // I read the ids that say which panel a replacement or removal is about, and refuse if the panel is not live.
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

  // I let HR fill an empty seat (left by a decline) with one new person at the panel's own date and time. The person must
  // pass every check again, exactly as when a panel is first picked by hand.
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

  // I let HR make a panel one seat smaller. With a bookingId I cancel that member (there must be another member left);
  // without one I drop an empty seat. Either way the panel size goes down by one, and if that leaves every remaining
  // member accepted, the candidate is told the date.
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

  // I let HR cancel a booking that is still pending or accepted. A cancel is not a decline, so it excludes nobody.
  function CancelBooking(user, bookingId) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const existing = IsPositiveInteger(bookingId) ? bookingStore.FindBookingById(bookingId) : null;
    if (!existing) return Refuse(404, 'That booking was not found.');
    // A cancel ends the whole panel. The candidate saw the date only if the panel was ready, so only then do I message them.
    const liveBookings = bookingStore.ListLiveBookingsForPhase(existing.applicationId, existing.phasePosition);
    const wasVisibleToCandidate = IsPanelReady(liveBookings);
    const calendarParties = bookingStore.FindBookingParties(bookingId);
    if (!bookingStore.CancelBooking(bookingId)) return Refuse(409, 'That booking can no longer be cancelled.');
    // The other members lose their interview too, so I tell them. The one HR clicked is told too once the date was confirmed, because they then hold an invite.
    liveBookings.forEach((member) => {
      if (member.id !== bookingId || wasVisibleToCandidate) calendarService.TellInterviewer(member, existing.applicationId, existing.phasePosition);
    });
    bookingStore.CancelLiveBookingsForPhase(existing.applicationId, existing.phasePosition);
    if (wasVisibleToCandidate) calendarService.TellCandidate(calendarParties, existing.phasePosition, CalendarMessages.WILL_RESCHEDULE);
    logger.LogInfo('Interview booking ' + bookingId + ' cancelled by user ' + user.id + '.');
    return { ok: true, status: 200 };
  }

  // I let an interviewer answer one of their own pending bookings. Someone else's booking looks like it does not exist.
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

  // I record that the interviewer accepts.
  function AcceptBooking(user, bookingId) {
    return AnswerBooking(user, bookingId, BookingStatuses.ACCEPTED, null);
  }

  // I record that the interviewer declines, with an optional reason.
  function DeclineBooking(user, bookingId, declineReason) {
    return AnswerBooking(user, bookingId, BookingStatuses.DECLINED, declineReason);
  }

  // I list what HR can book now: each interviewer-run phase of a shortlisted application with no live booking.
  function ListBookablePhasesForHr(user) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    // A phase whose earlier phases are not finished is listed with what it waits for, so HR sees why it cannot be booked yet.
    const phases = bookingStore.ListBookablePhases().map((row) => {
      const earlierUnfinished = progressService.FindUnfinishedPhases(row.applicationId, row.phasePosition) || [];
      const { panelSizes, ...rest } = row;
      return Object.assign(AddAnonymousLabel(rest), { waitingFor: DescribeUnfinishedPhases(earlierUnfinished), suggestedPanelSize: FindSuggestedPanelSize(panelSizes, row.phasePosition) });
    });
    return { ok: true, status: 200, phases };
  }

  // I list recent bookings for HR, including declines and their reasons.
  function ListBookingsForHr(user) {
    if (!CanBookInterviews(user.role)) return Refuse(403, NoAccessMessage);
    return { ok: true, status: 200, bookings: bookingStore.ListBookingsForHr().map(AddAnonymousLabel) };
  }

  // I list the signed-in interviewer's own upcoming bookings, using only the neutral candidate label.
  function ListBookingsForInterviewer(user) {
    if (!CanRespondToInterviews(user.role)) return Refuse(403, NoAccessMessage);
    const bookings = bookingStore.ListBookingsForInterviewer(user.id, FindTodayDate()).map(AddAnonymousLabel);
    return { ok: true, status: 200, bookings };
  }

  // I list the interviews the signed-in candidate may see. The interviewer's name is never included.
  function ListInterviewsForCandidate(user) {
    if (!CanViewOwnInterviews(user.role)) return Refuse(403, NoAccessMessage);
    return { ok: true, status: 200, interviews: bookingStore.ListBookingsForCandidate(user.id, FindTodayDate(), findHeldApplicationIds(user.id)) };
  }

  return { ListInterviewsForCandidate, SuggestBooking, BookInterview, ListChoices, BookChosenInterviewer, PlanBulkBookings, ConfirmBulkBookings, ReplacePanelMember, ShrinkPanel, CancelBooking, AcceptBooking, DeclineBooking, ListBookablePhasesForHr, ListBookingsForHr, ListBookingsForInterviewer };
}

module.exports = { CreateInterviewBookingService };
