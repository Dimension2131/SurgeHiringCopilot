'use strict';

(function InitialiseInterviewsPage() {
  const status = document.getElementById('interviews-status');
  const hrPanel = document.getElementById('hr-panel');
  const interviewerPanel = document.getElementById('interviewer-panel');
  const bookableList = document.getElementById('bookable-list');
  const bookingsList = document.getElementById('bookings-list');
  const mineList = document.getElementById('mine-list');
  const scoreList = document.getElementById('score-list');
  const messagesList = document.getElementById('messages-list');
  const completeHeading = document.getElementById('complete-heading');
  const completeList = document.getElementById('complete-list');
  let interviewFeedbackEnabled = false;
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  const PanelSizeLimits = Object.freeze({ MINIMUM: 1, MAXIMUM: 4 });
  const BookingStatusNames = Object.freeze({ PENDING: 'PENDING', ACCEPTED: 'ACCEPTED', DECLINED: 'DECLINED' });

  function AddText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function AddButton(parent, label, work, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.className = className || 'primary small';
    button.addEventListener('click', () => Surge.RunWithButtonDisabled(button, work));
    parent.appendChild(button);
    return button;
  }

  function AddField(parent, labelText, type) {
    const label = document.createElement('label');
    label.className = 'iv-field';
    label.textContent = labelText + ' ';
    const input = document.createElement('input');
    input.type = type;
    label.appendChild(input);
    parent.appendChild(label);
    return input;
  }

  function AddBookingStatusChip(parent, bookingStatus) {
    const statusClass = 'badge badge-booking badge-booking-' + String(bookingStatus).toLowerCase();
    return AddText(parent, 'span', String(bookingStatus).toLowerCase(), statusClass);
  }

  function DescribeBooking(booking) {
    return booking.label + ' · ' + booking.jobTitle + ' · ' + (booking.phaseName || 'Phase ' + booking.phasePosition) + ' · ' + booking.interviewDate + ' ' + booking.startTime;
  }

  const CompanyTimeZoneLabel = 'Asia/Colombo (Sri Lanka time)';

  function ToMinutes(clock) {
    const parts = String(clock).split(':');
    return Number(parts[0]) * 60 + Number(parts[1]);
  }

  function FormatClock(totalMinutes) {
    const wrapped = totalMinutes % (24 * 60);
    return String(Math.floor(wrapped / 60)).padStart(2, '0') + ':' + String(wrapped % 60).padStart(2, '0');
  }

  function DescribeTimeRange(booking) {
    if (!booking.durationMinutes) return booking.startTime;
    return booking.startTime + '\u2013' + FormatClock(ToMinutes(booking.startTime) + booking.durationMinutes);
  }

  function FormatDayHeading(isoDate) {
    return new Date(isoDate + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }

  function FindOverlappingIds(bookings) {
    const overlapping = new Set();
    bookings.forEach((first, index) => {
      bookings.slice(index + 1).forEach((second) => {
        if (first.interviewDate !== second.interviewDate || !first.durationMinutes || !second.durationMinutes) return;
        const firstStart = ToMinutes(first.startTime);
        const secondStart = ToMinutes(second.startTime);
        if (firstStart < secondStart + second.durationMinutes && secondStart < firstStart + first.durationMinutes) {
          overlapping.add(first.bookingId);
          overlapping.add(second.bookingId);
        }
      });
    });
    return overlapping;
  }

  function ShowError(result) {
    status.textContent = (result.data && result.data.error) || 'I could not save that. Please try again.';
  }

  function JoinNames(names) {
    if (names.length < 2) return names.join('');
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  function AddPanelSizePicker(parent, suggestedPanelSize) {
    const label = document.createElement('label');
    label.className = 'iv-field';
    label.textContent = 'Panel size ';
    const select = document.createElement('select');
    for (let size = PanelSizeLimits.MINIMUM; size <= PanelSizeLimits.MAXIMUM; size += 1) select.appendChild(new Option(String(size), String(size)));
    select.value = String(suggestedPanelSize || PanelSizeLimits.MINIMUM);
    label.appendChild(select);
    parent.appendChild(label);
    return select;
  }

  function DrawInterviewerPicker(data, answer, options) {
    const picker = document.createElement('div');
    picker.className = 'iv-picker';
    AddText(picker, 'p', 'People at the ' + data.targetLevel.toLowerCase() + ' level who can interview this phase.', 'hint');
    if (!data.choices.length) {
      AddText(picker, 'p', 'Nobody at that level is set up for this job role.', 'hint');
      answer.appendChild(picker);
      return;
    }
    if (!data.choices.some((choice) => choice.isAvailable)) AddText(picker, 'p', options.noOneFreeMessage, 'hint');
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'iv-picker-search';
    search.placeholder = 'Search by name';
    search.setAttribute('aria-label', 'Search interviewers');
    picker.appendChild(search);
    const list = document.createElement('div');
    list.className = 'iv-picker-list';
    const confirmBox = document.createElement('div');
    confirmBox.className = 'iv-answer';
    const chosenIds = [];
    const choiceButtons = data.choices.map((choice) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'iv-choice';
      button.disabled = !choice.isAvailable;
      button.setAttribute('aria-pressed', 'false');
      AddText(button, 'span', choice.displayName, 'iv-choice-name');
      const nextFree = choice.nextFreeDate ? 'next free ' + choice.nextFreeDate : 'no free date soon';
      AddText(button, 'span', choice.level.toLowerCase() + ', ' + choice.upcomingCount + ' upcoming, ' + nextFree, 'iv-choice-detail');
      if (!choice.isAvailable) AddText(button, 'span', choice.unavailableReason, 'iv-choice-reason');
      button.addEventListener('click', () => ToggleChoice(choice));
      list.appendChild(button);
      return button;
    });

    function DrawConfirm(isFull) {
      choiceButtons.forEach((button, index) => {
        const isChosen = chosenIds.includes(data.choices[index].interviewerId);
        button.classList.toggle('selected', isChosen);
        button.setAttribute('aria-pressed', String(isChosen));
      });
      confirmBox.replaceChildren();
      if (!chosenIds.length) return;
      const chosenSlot = options.describeSlot();
      const names = chosenIds.map((id) => data.choices.find((choice) => choice.interviewerId === id).displayName);
      AddText(confirmBox, 'p', JoinNames(names) + ' on ' + chosenSlot.requestedDate + ' at ' + chosenSlot.startTime + ' (' + data.durationMinutes + ' minutes)', 'iv-choice-summary');
      if (isFull) AddText(confirmBox, 'p', 'You have chosen ' + options.maxPick + ' already. Click a chosen person to remove them.', 'hint');
      if (chosenIds.length < options.maxPick) {
        AddText(confirmBox, 'p', 'Choose ' + options.maxPick + ' people. ' + chosenIds.length + ' chosen so far.', 'hint');
        return;
      }
      AddButton(confirmBox, options.confirmLabel, async () => {
        const booked = await options.submitChosen(chosenIds.slice(), chosenSlot);
        if (booked.status !== 201) {
          ShowError(booked);
          return options.reloadPicker();
        }
        Surge.ShowSuccessNotice(options.successNotice);
        return LoadHrLists();
      });
    }

    function ToggleChoice(choice) {
      const position = chosenIds.indexOf(choice.interviewerId);
      let isFull = false;
      if (position >= 0) chosenIds.splice(position, 1);
      else if (options.maxPick === PanelSizeLimits.MINIMUM) chosenIds.splice(0, chosenIds.length, choice.interviewerId);
      else if (chosenIds.length < options.maxPick) chosenIds.push(choice.interviewerId);
      else isFull = true;
      DrawConfirm(isFull);
    }

    const noMatch = AddText(picker, 'p', 'Nobody matches that search.', 'hint');
    noMatch.hidden = true;
    search.addEventListener('input', () => {
      const wanted = search.value.trim().toLowerCase();
      let shown = 0;
      choiceButtons.forEach((button, index) => {
        const isMatch = data.choices[index].displayName.toLowerCase().includes(wanted);
        button.hidden = !isMatch;
        if (isMatch) shown += 1;
      });
      noMatch.hidden = shown > 0;
    });
    picker.appendChild(list);
    picker.appendChild(confirmBox);
    answer.appendChild(picker);
  }

  function AddBookablePhase(phase, laterPhaseNames = []) {
    const isHrChat = phase.interviewerKind === 'HR_RECRUITER';
    const card = document.createElement('article');
    card.className = 'iv-card';
    const head = document.createElement('div');
    head.className = 'iv-card-head';
    AddText(head, 'span', phase.label, 'badge badge-neutral');
    AddText(head, 'h3', phase.jobTitle, 'iv-card-title');
    AddText(head, 'span', phase.phaseName, 'badge badge-in-review');
    card.appendChild(head);
    if (phase.declinedCount > 0) AddText(card, 'p', phase.declinedCount + ' interviewer(s) declined this phase already. They are left out.', 'hint');
    if (laterPhaseNames.length) AddText(card, 'p', 'Still to book after this: ' + laterPhaseNames.join(', ') + '.', 'hint');
    if (phase.waitingFor) {
      AddText(card, 'p', 'Not ready to book yet. First: ' + phase.waitingFor + '.', 'hint');
      bookableList.appendChild(card);
      return;
    }
    const fields = document.createElement('div');
    fields.className = 'iv-fields';
    const dateBox = AddField(fields, 'Date', 'date');
    const timeBox = AddField(fields, 'Start time', 'time');
    // An HR chat is always held by one HR recruiter, so it has no panel size to choose.
    const sizeBox = isHrChat ? { value: String(PanelSizeLimits.MINIMUM), addEventListener() {} } : AddPanelSizePicker(fields, phase.suggestedPanelSize);
    card.appendChild(fields);
    if (isHrChat) AddText(card, 'p', 'Held by one HR recruiter. Anyone free at that time can be chosen.', 'hint');
    if (!isHrChat && phase.suggestedPanelSize > PanelSizeLimits.MINIMUM) AddText(card, 'p', 'Suggested panel: ' + phase.suggestedPanelSize, 'hint');
    const answer = document.createElement('div');
    answer.className = 'iv-answer';
    answer.setAttribute('aria-live', 'polite');
    const slot = () => ({ applicationId: phase.applicationId, phasePosition: phase.phasePosition, requestedDate: dateBox.value, startTime: timeBox.value });
    const ReadPanelSize = () => Number(sizeBox.value);

    const actions = document.createElement('div');
    actions.className = 'iv-card-actions';
    AddButton(actions, 'Get suggestion', async () => {
      answer.replaceChildren();
      const result = await Surge.PostJson('/api/interviews/suggest', Object.assign(slot(), { panelSize: ReadPanelSize() }));
      if (result.status !== 200 || !result.data) return ShowError(result);
      status.textContent = '';
      const suggestion = result.data.suggestion;
      suggestion.notes.forEach((note) => AddText(answer, 'p', note, 'hint'));
      if (suggestion.outcome === 'NOBODY') return;
      const memberIds = suggestion.members.map((member) => member.interviewerId);
      const suggestionBox = document.createElement('div');
      suggestionBox.className = 'iv-suggestion';
      AddText(suggestionBox, 'p', JoinNames(suggestion.members.map((member) => member.interviewerName)) + ' on ' + suggestion.interviewDate + ' at ' + suggestion.startTime + ' (' + suggestion.durationMinutes + ' minutes)');
      AddButton(suggestionBox, memberIds.length > 1 ? 'Book panel' : (isHrChat ? 'Book this HR chat' : 'Book this interview'), async () => {
        const booked = await Surge.PostJson('/api/interviews/book', Object.assign(slot(), { expectedInterviewerIds: memberIds, expectedDate: suggestion.interviewDate }));
        if (booked.status !== 201) ShowError(booked);
        else Surge.ShowSuccessNotice('Interview booked.');
        await LoadHrLists();
      });
      answer.appendChild(suggestionBox);
    }, 'ghost small');
    const LoadPicker = async () => {
      answer.replaceChildren();
      const result = await Surge.PostJson('/api/interviews/choices', slot());
      if (result.status !== 200 || !result.data) return ShowError(result);
      status.textContent = '';
      const panelSize = ReadPanelSize();
      return DrawInterviewerPicker(result.data, answer, {
        maxPick: panelSize,
        describeSlot: slot,
        confirmLabel: panelSize > PanelSizeLimits.MINIMUM ? 'Book panel' : 'Book this person',
        successNotice: 'Interview booked.',
        noOneFreeMessage: 'Nobody is free at that date and time. Change the date or time and open the list again.',
        submitChosen: (interviewerIds, chosenSlot) => Surge.PostJson('/api/interviews/book-chosen', Object.assign({}, chosenSlot, { interviewerIds })),
        reloadPicker: LoadPicker,
      });
    };
    const chooseButton = AddButton(actions, isHrChat ? 'Choose HR recruiter' : 'Choose interviewer', LoadPicker, 'ghost small');
    sizeBox.addEventListener('change', () => {
      answer.replaceChildren();
      chooseButton.textContent = ReadPanelSize() > PanelSizeLimits.MINIMUM ? 'Choose interviewers' : 'Choose interviewer';
    });
    card.appendChild(actions);
    card.appendChild(answer);
    bookableList.appendChild(card);
  }

  // One card per candidate: the next phase to book. Later phases are named on that card instead of getting cards that cannot be used yet.
  function DrawBookablePhases(phases) {
    const groups = new Map();
    phases.forEach((phase) => {
      if (!groups.has(phase.applicationId)) groups.set(phase.applicationId, []);
      groups.get(phase.applicationId).push(phase);
    });
    groups.forEach((rows) => {
      const ordered = rows.slice().sort((first, second) => first.phasePosition - second.phasePosition);
      AddBookablePhase(ordered[0], ordered.slice(1).map((row) => row.phaseName));
    });
  }

  function AddPhaseToComplete(phase) {
    const card = document.createElement('article');
    card.className = 'iv-card';
    const head = document.createElement('div');
    head.className = 'iv-card-head';
    AddText(head, 'span', phase.label, 'badge badge-neutral');
    AddText(head, 'h3', phase.jobTitle, 'iv-card-title');
    AddText(head, 'span', phase.phaseName, 'badge badge-in-review');
    card.appendChild(head);
    const heldText = phase.interviewDate
      ? 'Held ' + phase.interviewDate + (phase.startTime ? ' at ' + phase.startTime : '') + (phase.heldBy && phase.heldBy.length ? ' by ' + phase.heldBy.join(', ') : '') + '.'
      : '';
    if (heldText) AddText(card, 'p', heldText, 'hint');
    const actions = document.createElement('div');
    actions.className = 'iv-card-actions';
    const confirmBox = document.createElement('div');
    confirmBox.className = 'iv-answer';
    confirmBox.setAttribute('aria-live', 'polite');
    // Completing a phase opens the next one for the candidate, so I ask for a second click that spells out what is being confirmed.
    AddButton(actions, 'Mark completed…', async () => {
      confirmBox.replaceChildren();
      AddText(confirmBox, 'p', 'Confirm: ' + phase.label + ', ' + phase.jobTitle + ', ' + phase.phaseName + (heldText ? '. ' + heldText : '.') + ' The candidate then moves on to the next phase.');
      const confirmActions = document.createElement('div');
      confirmActions.className = 'iv-card-actions';
      AddButton(confirmActions, 'Yes, mark completed', async () => {
        const result = await Surge.PostJson('/api/phase-completions', { applicationId: phase.applicationId, phasePosition: phase.phasePosition });
        if (result.status !== 200) ShowError(result);
        else Surge.ShowSuccessNotice('Phase marked completed.');
        await LoadPhasesToComplete();
        if (!hrPanel.hidden) await LoadHrLists();
      }, 'ghost small');
      AddButton(confirmActions, 'Cancel', async () => confirmBox.replaceChildren(), 'ghost small');
      confirmBox.appendChild(confirmActions);
    }, 'ghost small');
    card.appendChild(actions);
    card.appendChild(confirmBox);
    completeList.appendChild(card);
  }

  async function LoadPhasesToComplete() {
    const result = await Surge.GetJson('/api/phase-completions');
    completeList.replaceChildren();
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(status, 'I could not load the phases to complete.', LoadPhasesToComplete);
      return;
    }
    result.data.phases.forEach(AddPhaseToComplete);
    if (!result.data.phases.length) AddText(completeList, 'p', 'No interview phases are ready to be marked completed.', 'hint');
  }

  function FormatSavedTime(savedAt) {
    return new Date(savedAt).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' });
  }

  function AddViewScoresButton(actions, extra, bookingId) {
    const answer = document.createElement('div');
    answer.className = 'iv-answer';
    AddButton(actions, 'View scores', async () => {
      answer.replaceChildren();
      const result = await Surge.GetJson('/api/interview-scores/hr/' + bookingId);
      if (result.status !== 200 || !result.data) return ShowError(result);
      status.textContent = '';
      if (result.data.criteriaNote) AddText(answer, 'p', result.data.criteriaNote, 'hint');
      result.data.criteria.forEach((criterion) => {
        const scoreText = criterion.score === null ? 'not scored yet' : criterion.score + ' of 5';
        AddText(answer, 'p', criterion.name + ': ' + scoreText + (criterion.updatedAt ? ' (last changed ' + FormatSavedTime(criterion.updatedAt) + ' by ' + result.data.booking.interviewerName + ')' : ''));
        if (criterion.note) AddText(answer, 'p', criterion.note, 'hint');
      });
    }, 'ghost small');
    extra.appendChild(answer);
  }

  function StartBookingRow(booking, parentList, titleText) {
    const row = document.createElement('section');
    row.className = 'booking-row is-' + String(booking.status).toLowerCase();
    const info = document.createElement('div');
    info.className = 'booking-info';
    AddText(info, 'p', titleText || DescribeBooking(booking), 'booking-title');
    const actions = document.createElement('div');
    actions.className = 'booking-actions';
    const extra = document.createElement('div');
    extra.className = 'booking-extra';
    row.append(info, actions, extra);
    parentList.appendChild(row);
    return { row, info, actions, extra };
  }

  function AddHrBooking(booking) {
    const { info, actions, extra } = StartBookingRow(booking, bookingsList);
    const meta = document.createElement('div');
    meta.className = 'booking-meta';
    AddText(meta, 'span', booking.interviewerName);
    AddBookingStatusChip(meta, booking.status);
    info.appendChild(meta);
    if (booking.declineReason) AddText(info, 'p', 'Reason given: ' + booking.declineReason, 'hint');
    if (interviewFeedbackEnabled && booking.status === 'ACCEPTED') AddViewScoresButton(actions, extra, booking.bookingId);
    if (booking.status === 'PENDING' || booking.status === 'ACCEPTED') {
      AddButton(actions, 'Cancel booking', async () => {
        const result = await Surge.PostJson('/api/interviews/cancel/' + booking.bookingId, {});
        if (result.status !== 200) ShowError(result);
        else Surge.ShowSuccessNotice('Booking cancelled.');
        await LoadHrLists();
      }, 'ghost small danger');
    }
  }

  function IsLiveBooking(booking) {
    return booking.status === BookingStatusNames.PENDING || booking.status === BookingStatusNames.ACCEPTED;
  }

  async function ChangePanel(path, body, successMessage) {
    const result = await Surge.PostJson(path, body);
    if (result.status !== 200) ShowError(result);
    else Surge.ShowSuccessNotice(successMessage);
    await LoadHrLists();
  }

  function AddPanelMember(list, member, canRemove) {
    const item = document.createElement('li');
    item.className = 'panel-member';
    AddText(item, 'span', member.interviewerName, 'panel-member-name');
    AddBookingStatusChip(item, member.status);
    const memberActions = document.createElement('div');
    memberActions.className = 'panel-member-actions';
    item.appendChild(memberActions);
    if (interviewFeedbackEnabled && member.status === BookingStatusNames.ACCEPTED) AddViewScoresButton(memberActions, item, member.bookingId);
    if (canRemove) {
      AddButton(memberActions, 'Remove', () => ChangePanel('/api/interviews/shrink',
        { applicationId: member.applicationId, phasePosition: member.phasePosition, bookingId: member.bookingId }, 'Interviewer removed.'), 'ghost small danger');
    }
    list.appendChild(item);
  }

  function AddDeclinedMember(list, member) {
    const item = document.createElement('li');
    item.className = 'panel-member is-declined';
    AddText(item, 'span', member.interviewerName, 'panel-member-name');
    AddBookingStatusChip(item, member.status);
    if (member.declineReason) AddText(item, 'span', 'Reason given: ' + member.declineReason, 'panel-member-reason');
    list.appendChild(item);
  }

  function AddPanelCard(liveRows, declinedRows) {
    const members = liveRows.slice().sort((earlier, later) => earlier.bookingId - later.bookingId);
    const first = members[0];
    const emptySeatCount = first.panelSize - first.liveCount;
    const isReady = emptySeatCount === 0 && members.every((member) => member.status === BookingStatusNames.ACCEPTED);
    const { info, actions, extra } = StartBookingRow(Object.assign({}, first, { status: isReady ? BookingStatusNames.ACCEPTED : BookingStatusNames.PENDING }), bookingsList);
    const meta = document.createElement('div');
    meta.className = 'booking-meta';
    AddText(meta, 'span', first.liveCount + ' of ' + first.panelSize + ' seats filled', 'badge badge-neutral');
    info.appendChild(meta);

    const list = document.createElement('ul');
    list.className = 'panel-members';
    const canRemoveMember = first.panelSize > PanelSizeLimits.MINIMUM && members.length > PanelSizeLimits.MINIMUM;
    members.forEach((member) => AddPanelMember(list, member, canRemoveMember));
    declinedRows.forEach((member) => AddDeclinedMember(list, member));
    for (let seat = 0; seat < emptySeatCount; seat += 1) AddText(list, 'li', 'Empty seat: waiting for a replacement.', 'panel-member panel-empty');
    info.appendChild(list);

    const pickerArea = document.createElement('div');
    pickerArea.className = 'iv-answer';
    extra.appendChild(pickerArea);
    const LoadReplacementPicker = async () => {
      pickerArea.replaceChildren();
      const panel = { applicationId: first.applicationId, phasePosition: first.phasePosition };
      const result = await Surge.PostJson('/api/interviews/choices', Object.assign({ isForReplacement: true }, panel));
      if (result.status !== 200 || !result.data) return ShowError(result);
      status.textContent = '';
      return DrawInterviewerPicker(result.data, pickerArea, {
        maxPick: PanelSizeLimits.MINIMUM,
        describeSlot: () => ({ requestedDate: first.interviewDate, startTime: first.startTime }),
        confirmLabel: 'Use this person',
        successNotice: 'Seat filled.',
        noOneFreeMessage: 'Nobody is free at the date and time of this panel. You can remove the seat instead.',
        submitChosen: (interviewerIds) => Surge.PostJson('/api/interviews/replace', Object.assign({ interviewerId: interviewerIds[0] }, panel)),
        reloadPicker: LoadReplacementPicker,
      });
    };
    if (emptySeatCount > 0) {
      AddButton(actions, 'Replace', LoadReplacementPicker, 'ghost small');
      if (first.panelSize > PanelSizeLimits.MINIMUM) {
        AddButton(actions, 'Remove seat', () => ChangePanel('/api/interviews/shrink',
          { applicationId: first.applicationId, phasePosition: first.phasePosition }, 'Seat removed.'), 'ghost small danger');
      }
    }
    AddButton(actions, first.panelSize > PanelSizeLimits.MINIMUM ? 'Cancel panel' : 'Cancel booking',
      () => ChangePanel('/api/interviews/cancel/' + first.bookingId, {}, 'Booking cancelled.'), 'ghost small danger');
  }

  function DrawHrBookings(bookings) {
    const groups = new Map();
    bookings.forEach((booking) => {
      const key = booking.applicationId + ':' + booking.phasePosition;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(booking);
    });
    groups.forEach((rows) => {
      const liveRows = rows.filter(IsLiveBooking);
      if (liveRows.length === 0) return rows.forEach(AddHrBooking);
      return AddPanelCard(liveRows, rows.filter((row) => row.status === BookingStatusNames.DECLINED));
    });
  }

  const bulkVacancy = document.getElementById('bulk-vacancy');
  const bulkPhase = document.getElementById('bulk-phase');
  const bulkCandidates = document.getElementById('bulk-candidates');
  const bulkDay = document.getElementById('bulk-day');
  const bulkDays = document.getElementById('bulk-days');
  const bulkAnswer = document.getElementById('bulk-answer');
  const bulkPanelSize = document.getElementById('bulk-panel-size');
  for (let size = PanelSizeLimits.MINIMUM; size <= PanelSizeLimits.MAXIMUM; size += 1) bulkPanelSize.appendChild(new Option(String(size), String(size)));
  const chosenDays = new Set();
  let bulkRows = [];

  function FillSelect(select, rows, valueKey, textKey) {
    const previous = select.value;
    const options = new Map(rows.map((row) => [String(row[valueKey]), row[textKey]]));
    select.replaceChildren(...Array.from(options, ([value, text]) => new Option(text, value)));
    if (options.has(previous)) select.value = previous;
  }

  function DrawBulkCandidates() {
    bulkAnswer.replaceChildren();
    bulkCandidates.replaceChildren();
    AddText(bulkCandidates, 'legend', 'Candidates');
    const rowsOfPhase = bulkRows.filter((row) => String(row.requestId) === bulkVacancy.value && String(row.phasePosition) === bulkPhase.value);
    bulkPanelSize.value = String((rowsOfPhase[0] && rowsOfPhase[0].suggestedPanelSize) || PanelSizeLimits.MINIMUM);
    // An HR chat is held by one recruiter, so the panel size cannot be changed for it.
    bulkPanelSize.disabled = Boolean(rowsOfPhase[0] && rowsOfPhase[0].interviewerKind === 'HR_RECRUITER');
    const readyRows = rowsOfPhase.filter((row) => !row.waitingFor);
    const notReadyRows = rowsOfPhase.filter((row) => row.waitingFor);
    readyRows.forEach((row) => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = String(row.applicationId);
      label.append(box, ' ' + row.label);
      bulkCandidates.appendChild(label);
    });
    if (rowsOfPhase.length && !readyRows.length) AddText(bulkCandidates, 'p', 'Nobody is ready for this phase yet.', 'hint');
    if (notReadyRows.length) {
      // Candidates who cannot be booked yet are kept out of the checkbox list and explained once, in plain words.
      const details = document.createElement('details');
      AddText(details, 'summary', 'Not ready yet (' + notReadyRows.length + ')');
      notReadyRows.forEach((row) => AddText(details, 'p', row.label + ' needs this first: ' + row.waitingFor + '.', 'hint'));
      bulkCandidates.appendChild(details);
    }
    if (!bulkRows.length) AddText(bulkCandidates, 'p', 'Nothing is waiting to be booked.', 'hint');
  }

  let addressBulkChoice = Surge.PageState.Read();
  function WriteBulkToAddress() {
    Surge.PageState.Replace({ vacancy: bulkVacancy.value, phase: bulkPhase.value });
  }

  function DrawBulkPhases() {
    FillSelect(bulkPhase, bulkRows.filter((row) => String(row.requestId) === bulkVacancy.value), 'phasePosition', 'phaseName');
    if (addressBulkChoice) {
      const wantedPhase = addressBulkChoice.get('phase');
      if (wantedPhase && Array.from(bulkPhase.options).some((option) => option.value === wantedPhase)) bulkPhase.value = wantedPhase;
      addressBulkChoice = null;
    }
    DrawBulkCandidates();
    WriteBulkToAddress();
  }

  function LoadBulkForm(phases) {
    bulkRows = phases.map((row) => Object.assign({ vacancyName: row.jobTitle + ' (#' + row.requestId + ')' }, row));
    FillSelect(bulkVacancy, bulkRows, 'requestId', 'vacancyName');
    if (addressBulkChoice) {
      const wantedVacancy = addressBulkChoice.get('vacancy');
      if (wantedVacancy && Array.from(bulkVacancy.options).some((option) => option.value === wantedVacancy)) bulkVacancy.value = wantedVacancy;
      else addressBulkChoice = null;
    }
    DrawBulkPhases();
  }

  function DrawBulkDays() {
    bulkAnswer.replaceChildren();
    bulkDays.replaceChildren();
    Array.from(chosenDays).sort().forEach((day) => {
      AddButton(bulkDays, day + ' ×', async () => { chosenDays.delete(day); DrawBulkDays(); }, 'ghost small')
        .setAttribute('aria-label', 'Remove ' + day);
    });
  }

  function DrawBulkPlan(plan, request) {
    bulkAnswer.replaceChildren();
    plan.planned.forEach((item) => AddText(bulkAnswer, 'p', item.label + ': ' + (item.panelSize > PanelSizeLimits.MINIMUM ? 'Panel of ' + item.panelSize + ': ' : '')
      + item.interviewerNames.join(', ') + ' on ' + item.interviewDate + ' at ' + item.startTime + (item.note ? '. ' + item.note : '')));
    plan.unplaced.forEach((item) => AddText(bulkAnswer, 'p', item.label + ' not placed: ' + item.reason, 'hint'));
    if (!plan.planned.length) return;
    AddButton(bulkAnswer, 'Book ' + plan.planned.length + ' interview(s)', async () => {
      const result = await Surge.PostJson('/api/interviews/book-plan', Object.assign({}, request, { bookings: plan.planned.map((item) => (
        { applicationId: item.applicationId, interviewerIds: item.interviewerIds, interviewDate: item.interviewDate, startTime: item.startTime })) }));
      if (result.status !== 200 || !result.data) return ShowError(result);
      status.textContent = '';
      await LoadHrLists();
      bulkAnswer.replaceChildren();
      result.data.results.forEach((item) => AddText(bulkAnswer, 'p', item.label + (item.isBooked ? ': booked.' : ' not booked: ' + item.error), item.isBooked ? '' : 'hint'));
    });
  }

  bulkVacancy.addEventListener('change', DrawBulkPhases);
  bulkPhase.addEventListener('change', () => { DrawBulkCandidates(); WriteBulkToAddress(); });
  bulkCandidates.addEventListener('change', () => bulkAnswer.replaceChildren());
  document.getElementById('bulk-add-day').addEventListener('click', () => {
    if (bulkDay.value) chosenDays.add(bulkDay.value);
    DrawBulkDays();
  });
  const planButton = document.getElementById('bulk-plan');
  planButton.addEventListener('click', () => Surge.RunWithButtonDisabled(planButton, async () => {
    const request = { requestId: Number(bulkVacancy.value), phasePosition: Number(bulkPhase.value), workingDates: Array.from(chosenDays) };
    const applicationIds = Array.from(bulkCandidates.querySelectorAll('input:checked'), (box) => Number(box.value));
    const result = await Surge.PostJson('/api/interviews/plan', Object.assign({ applicationIds, panelSize: Number(bulkPanelSize.value) }, request));
    bulkAnswer.replaceChildren();
    if (result.status !== 200 || !result.data) return ShowError(result);
    status.textContent = '';
    DrawBulkPlan(result.data, request);
  }));

  async function LoadHrLists() {
    const [bookable, bookings] = await Promise.all([Surge.GetJson('/api/interviews/bookable'), Surge.GetJson('/api/interviews/bookings')]);
    bookableList.replaceChildren();
    bookingsList.replaceChildren();
    if (bookable.status !== 200 || bookings.status !== 200) {
      Surge.ShowRetryableError(status, 'I could not load the lists.', LoadHrLists);
      return;
    }
    LoadBulkForm(bookable.data.phases);
    DrawBookablePhases(bookable.data.phases);
    DrawHrBookings(bookings.data.bookings);
    if (!bookable.data.phases.length) AddText(bookableList, 'p', 'Nothing is waiting to be booked.', 'hint');
    if (!bookings.data.bookings.length) AddText(bookingsList, 'p', 'No bookings yet.', 'hint');
  }

  function AddMyBooking(booking, overlappingIds, parentList) {
    const title = DescribeTimeRange(booking) + ' \u00b7 ' + booking.label + ' \u00b7 ' + booking.jobTitle + ' \u00b7 ' + (booking.phaseName || 'Phase ' + booking.phasePosition);
    const { info, actions, extra } = StartBookingRow(booking, parentList, title);
    const meta = document.createElement('div');
    meta.className = 'booking-meta';
    AddBookingStatusChip(meta, booking.status);
    if (overlappingIds.has(booking.bookingId)) AddText(meta, 'span', 'Overlaps another interview you have', 'badge badge-booking badge-booking-declined');
    info.appendChild(meta);
    if (booking.status === 'PENDING') {
      const reasonBox = AddField(extra, 'Reason if declining (optional)', 'text');
      reasonBox.maxLength = 300;
      AddButton(actions, 'Accept', async () => {
        const result = await Surge.PostJson('/api/interviews/accept/' + booking.bookingId, {});
        if (result.status !== 200) ShowError(result);
        else Surge.ShowSuccessNotice('Interview accepted.');
        await LoadMine();
      });
      AddButton(actions, 'Decline', async () => {
        const result = await Surge.PostJson('/api/interviews/decline/' + booking.bookingId, { reason: reasonBox.value });
        if (result.status !== 200) ShowError(result);
        else Surge.ShowSuccessNotice('Interview declined.');
        await LoadMine();
      }, 'ghost small');
    }
  }

  function DrawMySchedule(bookings) {
    if (!bookings.length) return;
    AddText(mineList, 'p', 'Your schedule, by day. All times are ' + CompanyTimeZoneLabel + '. Check them against meetings in your own calendar.', 'hint');
    const overlappingIds = FindOverlappingIds(bookings);
    const days = [];
    bookings.forEach((booking) => {
      const last = days[days.length - 1];
      if (last && last.date === booking.interviewDate) last.items.push(booking);
      else days.push({ date: booking.interviewDate, items: [booking] });
    });
    days.forEach((day) => {
      const group = document.createElement('section');
      group.className = 'schedule-day';
      AddText(group, 'h3', FormatDayHeading(day.date) + ' \u00b7 ' + day.items.length + (day.items.length === 1 ? ' interview' : ' interviews'), 'schedule-day-title');
      mineList.appendChild(group);
      day.items.forEach((booking) => AddMyBooking(booking, overlappingIds, group));
    });
  }

  async function LoadMine() {
    const result = await Surge.GetJson('/api/interviews/mine');
    mineList.replaceChildren();
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(status, 'I could not load your interviews.', LoadMine);
      return;
    }
    DrawMySchedule(result.data.bookings);
    if (!result.data.bookings.length) AddText(mineList, 'p', 'You have no upcoming interviews.', 'hint');
    await Surge.QuestionPacks.LoadReadablePacks(document.getElementById('packs-list'));
  }

  function AddCriterionEditor(parent, bookingId, criterion, sheet) {
    const section = document.createElement('section');
    section.className = 'iv-card';
    AddText(section, 'h4', criterion.name + ' · ' + (criterion.category === 'MUST_HAVE' ? 'must have' : 'nice to have') + ' · weight ' + criterion.weight, 'iv-card-title');
    const meaning = document.createElement('details');
    AddText(meaning, 'summary', 'What each score means');
    criterion.scoreDescriptions.forEach((description, index) => AddText(meaning, 'p', (index + 1) + ': ' + description, 'hint'));
    section.appendChild(meaning);

    const scoreLabel = document.createElement('label');
    scoreLabel.className = 'iv-field';
    scoreLabel.textContent = 'Score ';
    const scoreBox = document.createElement('select');
    const placeholder = new Option('Choose', '');
    scoreBox.appendChild(placeholder);
    for (let value = sheet.scoreRange.min; value <= sheet.scoreRange.max; value += 1) scoreBox.appendChild(new Option(String(value), String(value)));
    scoreBox.value = criterion.score === null ? '' : String(criterion.score);
    scoreLabel.appendChild(scoreBox);
    section.appendChild(scoreLabel);

    const noteLabel = document.createElement('label');
    noteLabel.className = 'iv-field';
    noteLabel.textContent = 'Note (optional) ';
    const noteBox = document.createElement('textarea');
    noteBox.rows = 3;
    noteBox.maxLength = sheet.scoreRange.noteMaxCharacters;
    noteBox.value = criterion.note;
    noteLabel.appendChild(noteBox);
    section.appendChild(noteLabel);

    const answer = AddText(section, 'p', criterion.updatedAt ? 'Saved ' + FormatSavedTime(criterion.updatedAt) : '', 'hint');
    answer.setAttribute('role', 'status');
    const isOpen = sheet.state === 'OPEN';
    scoreBox.disabled = !isOpen;
    noteBox.disabled = !isOpen;
    if (isOpen) {
      AddButton(section, 'Save', async () => {
        if (scoreBox.value === '') { answer.textContent = 'Choose a score from 1 to 5.'; return; }
        const result = await Surge.PostJson('/api/interview-scores/mine/' + bookingId + '/criteria/' + criterion.criterionId, { score: Number(scoreBox.value), note: noteBox.value });
        if (result.status === 200 && result.data) { answer.textContent = 'Saved ' + FormatSavedTime(result.data.saved.updatedAt); Surge.ShowSuccessNotice('Score saved.'); return; }
        const fieldProblem = result.data && result.data.fields && (result.data.fields.score || result.data.fields.note);
        answer.textContent = fieldProblem || (result.data && result.data.error) || 'I could not save that. Please try again.';
      });
    }
    parent.appendChild(section);
  }

  async function ShowScoringSheet(sheetArea, bookingId) {
    sheetArea.replaceChildren();
    const result = await Surge.GetJson('/api/interview-scores/mine/' + bookingId);
    if (result.status !== 200 || !result.data) return ShowError(result);
    status.textContent = '';
    if (result.data.stateMessage) AddText(sheetArea, 'p', result.data.stateMessage, 'hint');
    result.data.criteria.forEach((criterion) => AddCriterionEditor(sheetArea, bookingId, criterion, result.data));
  }

  function AddInterviewToScore(interview) {
    const row = document.createElement('section');
    row.className = 'iv-card';
    AddText(row, 'p', DescribeBooking(interview) + ' · ' + interview.scoredCount + ' criteria scored', 'iv-card-title');
    if (interview.stateMessage) AddText(row, 'p', interview.stateMessage, 'hint');
    const sheetArea = document.createElement('div');
    AddButton(row, 'Open scoring sheet', () => ShowScoringSheet(sheetArea, interview.bookingId), 'ghost small');
    row.appendChild(sheetArea);
    scoreList.appendChild(row);
  }

  async function LoadScoreList() {
    const result = await Surge.GetJson('/api/interview-scores/mine');
    scoreList.replaceChildren();
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(status, 'I could not load your interviews to score.', LoadScoreList);
      return;
    }
    result.data.interviews.forEach(AddInterviewToScore);
    if (!result.data.interviews.length) AddText(scoreList, 'p', 'Nothing is ready to score yet.', 'hint');
  }

  async function LoadMessages() {
    const result = await Surge.GetJson('/api/messages');
    messagesList.replaceChildren();
    if (result.status !== 200 || !result.data) return;
    result.data.messages.forEach((message) => {
      const row = document.createElement('section');
      row.className = 'iv-card';
      AddText(row, 'p', message.subject, 'iv-card-title');
      AddText(row, 'p', message.body, 'hint');
      messagesList.appendChild(row);
    });
    if (!result.data.messages.length) AddText(messagesList, 'p', 'No messages yet.', 'hint');
  }

  async function Start() {
    const result = await Surge.GetCurrentUser();
    if (result.status === 401 || !result.data) return Surge.GoToSignIn();
    const user = result.data.user;
    interviewFeedbackEnabled = Boolean(user.abilities && user.abilities.interviewFeedbackEnabled);
    const feedbackSection = document.getElementById('interview-feedback-section');
    if (feedbackSection) feedbackSection.hidden = !interviewFeedbackEnabled;
    status.textContent = '';
    LoadMessages().catch(() => {});
    if (user.abilities.completeInterviewPhases) {
      completeHeading.hidden = false;
      completeList.hidden = false;
      LoadPhasesToComplete().catch(() => {});
    }
    if (user.abilities.bookInterviews) {
      hrPanel.hidden = false;
      await LoadHrLists();
    } else if (user.abilities.respondToInterviews) {
      interviewerPanel.hidden = false;
      await LoadMine();
      if (interviewFeedbackEnabled) await LoadScoreList();
    }
  }

  const loadingSkeleton = document.querySelector('.skeleton-list');
  Start().catch(() => { Surge.ShowRetryableError(status, 'I could not load this page.', Start); })
    .finally(() => { if (loadingSkeleton) loadingSkeleton.hidden = true; });
})();
