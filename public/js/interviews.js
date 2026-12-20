'use strict';

// I show HR the interviews still to book and the bookings made, and I show an interviewer their own requests
// to accept or decline. Everything from the server goes onto the page as text.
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

  // I repeat the panel size limits of src/config/PanelRules.js, because the browser cannot load that file.
  const PanelSizeLimits = Object.freeze({ MINIMUM: 1, MAXIMUM: 4 });
  // I name the booking statuses the server sends, so the new code below never writes a status as a bare word.
  const BookingStatusNames = Object.freeze({ PENDING: 'PENDING', ACCEPTED: 'ACCEPTED', DECLINED: 'DECLINED' });

  // I add an element with plain text to a parent.
  function AddText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  // I add a button that runs a piece of work with the button switched off while it runs. Without a style class it is
  // a small primary button; the secondary and destructive buttons pass "ghost small" or "ghost small danger".
  function AddButton(parent, label, work, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.className = className || 'primary small';
    button.addEventListener('click', () => Surge.RunWithButtonDisabled(button, work));
    parent.appendChild(button);
    return button;
  }

  // I add a labelled input and return it.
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

  // I add a small coloured chip that shows a booking's status in lower case words, such as "pending".
  function AddBookingStatusChip(parent, bookingStatus) {
    const statusClass = 'badge badge-booking badge-booking-' + String(bookingStatus).toLowerCase();
    return AddText(parent, 'span', String(bookingStatus).toLowerCase(), statusClass);
  }

  // I describe a booking's date, time and phase in one line.
  function DescribeBooking(booking) {
    return booking.label + ' · ' + booking.jobTitle + ' · ' + (booking.phaseName || 'Phase ' + booking.phasePosition) + ' · ' + booking.interviewDate + ' ' + booking.startTime;
  }

  // I say what went wrong in the server's words.
  function ShowError(result) {
    status.textContent = (result.data && result.data.error) || 'I could not save that. Please try again.';
  }

  // I put "and" before the last name of a list, so three people read "Ann, Bob and Cy".
  function JoinNames(names) {
    if (names.length < 2) return names.join('');
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  // I add a drop-down for the panel size (1 to 4) with the size the Project Lead suggested already chosen, and return it.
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

  // I draw the list of people HR may pick by hand: a search box and one button per person with their level, load and
  // next free date. Someone who cannot take the chosen date and time is greyed out with the reason and cannot be
  // clicked. HR ticks exactly options.maxPick people (one person replaces the earlier choice; for a bigger panel a click
  // adds or removes a person), then a confirm button appears. The server checks everything again before it books.
  // options holds: maxPick, describeSlot() (the date and time to show and send), confirmLabel, successNotice,
  // noOneFreeMessage, submitChosen(interviewerIds, slot) (the call that books) and reloadPicker (draws a fresh list).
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

    // I show who is chosen so far, and the confirm button once exactly the wanted number of people are chosen.
    // I copy the date and time at the moment of choosing, so what the page shows is what is sent.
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
          // The list was out of date, so I draw a fresh one instead of leaving the old choice on screen.
          return options.reloadPicker();
        }
        Surge.ShowSuccessNotice(options.successNotice);
        return LoadHrLists();
      });
    }

    // I add or remove one person from the choice. When one person is wanted, a new click simply replaces the old choice.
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

  // I draw one phase HR can book as a card: who and what at the top, date, time and panel size side by side, then the
  // suggested panel and the Book button once HR asks for it.
  function AddBookablePhase(phase) {
    const card = document.createElement('article');
    card.className = 'iv-card';
    const head = document.createElement('div');
    head.className = 'iv-card-head';
    AddText(head, 'span', phase.label, 'badge badge-neutral');
    AddText(head, 'h3', phase.jobTitle, 'iv-card-title');
    AddText(head, 'span', phase.phaseName, 'badge badge-in-review');
    card.appendChild(head);
    if (phase.declinedCount > 0) AddText(card, 'p', phase.declinedCount + ' interviewer(s) declined this phase already. They are left out.', 'hint');
    // I do not offer a date for a phase whose earlier phases are not finished, because the server would refuse it.
    if (phase.waitingFor) {
      AddText(card, 'p', 'Waiting for the earlier phases: ' + phase.waitingFor + '.', 'hint');
      bookableList.appendChild(card);
      return;
    }
    const fields = document.createElement('div');
    fields.className = 'iv-fields';
    const dateBox = AddField(fields, 'Date', 'date');
    const timeBox = AddField(fields, 'Start time', 'time');
    const sizeBox = AddPanelSizePicker(fields, phase.suggestedPanelSize);
    card.appendChild(fields);
    if (phase.suggestedPanelSize > PanelSizeLimits.MINIMUM) AddText(card, 'p', 'Suggested panel: ' + phase.suggestedPanelSize, 'hint');
    const answer = document.createElement('div');
    answer.className = 'iv-answer';
    answer.setAttribute('aria-live', 'polite');
    const slot = () => ({ applicationId: phase.applicationId, phasePosition: phase.phasePosition, requestedDate: dateBox.value, startTime: timeBox.value });
    // I read the panel size HR has chosen as a number.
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
      AddButton(suggestionBox, memberIds.length > 1 ? 'Book panel' : 'Book this interview', async () => {
        const booked = await Surge.PostJson('/api/interviews/book', Object.assign(slot(), { expectedInterviewerIds: memberIds, expectedDate: suggestion.interviewDate }));
        if (booked.status !== 201) ShowError(booked);
        else Surge.ShowSuccessNotice('Interview booked.');
        await LoadHrLists();
      });
      answer.appendChild(suggestionBox);
    }, 'ghost small');
    // HR may also pick the people by hand instead of taking the suggestion: as many as the panel size says.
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
    const chooseButton = AddButton(actions, 'Choose interviewer', LoadPicker, 'ghost small');
    // A new size makes an earlier suggestion or list out of date, so I clear it and name the button for the number of people.
    sizeBox.addEventListener('change', () => {
      answer.replaceChildren();
      chooseButton.textContent = ReadPanelSize() > PanelSizeLimits.MINIMUM ? 'Choose interviewers' : 'Choose interviewer';
    });
    card.appendChild(actions);
    card.appendChild(answer);
    bookableList.appendChild(card);
  }

  // I draw one unscored phase the signed-in person can mark completed, with its button. HR marks the HR chat and the
  // Project Lead marks their final conversation; the server decides which of them this person may mark.
  function AddPhaseToComplete(phase) {
    const card = document.createElement('article');
    card.className = 'iv-card';
    const head = document.createElement('div');
    head.className = 'iv-card-head';
    AddText(head, 'span', phase.label, 'badge badge-neutral');
    AddText(head, 'h3', phase.jobTitle, 'iv-card-title');
    AddText(head, 'span', phase.phaseName, 'badge badge-in-review');
    card.appendChild(head);
    const actions = document.createElement('div');
    actions.className = 'iv-card-actions';
    AddButton(actions, 'Mark completed', async () => {
      const result = await Surge.PostJson('/api/phase-completions', { applicationId: phase.applicationId, phasePosition: phase.phasePosition });
      if (result.status !== 200) ShowError(result);
      else Surge.ShowSuccessNotice('Phase marked completed.');
      await LoadPhasesToComplete();
      // A finished phase can unlock the next one for booking, so HR's list is refreshed too.
      if (!hrPanel.hidden) await LoadHrLists();
    }, 'ghost small');
    card.appendChild(actions);
    completeList.appendChild(card);
  }

  // I show the phases this person can mark completed, or one calm sentence when there are none.
  async function LoadPhasesToComplete() {
    const result = await Surge.GetJson('/api/phase-completions');
    completeList.replaceChildren();
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(status, 'I could not load the phases to complete.', LoadPhasesToComplete);
      return;
    }
    result.data.phases.forEach(AddPhaseToComplete);
    if (!result.data.phases.length) AddText(completeList, 'p', 'No phases are waiting to be marked completed.', 'hint');
  }

  // I turn a saved time (stored in UTC) into Sri Lanka time, because that is the time everyone on this page works in.
  function FormatSavedTime(savedAt) {
    return new Date(savedAt).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' });
  }

  // I add a button that shows HR the scores saved for one booking. HR can read them but not change them.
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

  // I start one booking row: the description and status on the left, an empty action area on the right and an
  // empty area underneath for anything that needs the full width. I return the pieces so the caller can fill them.
  function StartBookingRow(booking, parentList) {
    const row = document.createElement('section');
    row.className = 'booking-row is-' + String(booking.status).toLowerCase();
    const info = document.createElement('div');
    info.className = 'booking-info';
    AddText(info, 'p', DescribeBooking(booking), 'booking-title');
    const actions = document.createElement('div');
    actions.className = 'booking-actions';
    const extra = document.createElement('div');
    extra.className = 'booking-extra';
    row.append(info, actions, extra);
    parentList.appendChild(row);
    return { row, info, actions, extra };
  }

  // I draw one booking in HR's list, with a Cancel button while it is still live.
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

  // I say whether a booking is still live: waiting for an answer, or accepted.
  function IsLiveBooking(booking) {
    return booking.status === BookingStatusNames.PENDING || booking.status === BookingStatusNames.ACCEPTED;
  }

  // I send one change to a live panel, show the server's refusal if there is one, and redraw HR's lists.
  async function ChangePanel(path, body, successMessage) {
    const result = await Surge.PostJson(path, body);
    if (result.status !== 200) ShowError(result);
    else Surge.ShowSuccessNotice(successMessage);
    await LoadHrLists();
  }

  // I draw one live member of a panel: the name, their answer, and the buttons HR may use on that person alone.
  function AddPanelMember(list, member, canRemove) {
    const item = document.createElement('li');
    item.className = 'panel-member';
    AddText(item, 'span', member.interviewerName, 'panel-member-name');
    AddBookingStatusChip(item, member.status);
    const memberActions = document.createElement('div');
    memberActions.className = 'panel-member-actions';
    item.appendChild(memberActions);
    // The scores open underneath this member, so the actions are in place before the answer area is added.
    if (interviewFeedbackEnabled && member.status === BookingStatusNames.ACCEPTED) AddViewScoresButton(memberActions, item, member.bookingId);
    if (canRemove) {
      AddButton(memberActions, 'Remove', () => ChangePanel('/api/interviews/shrink',
        { applicationId: member.applicationId, phasePosition: member.phasePosition, bookingId: member.bookingId }, 'Interviewer removed.'), 'ghost small danger');
    }
    list.appendChild(item);
  }

  // I draw one member who declined, so HR sees who left an empty seat and why. Nothing can be done to a declined member.
  function AddDeclinedMember(list, member) {
    const item = document.createElement('li');
    item.className = 'panel-member is-declined';
    AddText(item, 'span', member.interviewerName, 'panel-member-name');
    AddBookingStatusChip(item, member.status);
    if (member.declineReason) AddText(item, 'span', 'Reason given: ' + member.declineReason, 'panel-member-reason');
    list.appendChild(item);
  }

  // I draw one live panel as one card: how many seats are filled, each member with their answer, an empty-seat line
  // for every seat a decline left, and the buttons for the whole panel (Replace and Remove seat when a seat is empty,
  // and Cancel). Replace opens the same picker as booking, at the panel's own date and time.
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
    // The server refuses to remove the last member, and to remove anyone from a panel of one, so I do not offer it.
    const canRemoveMember = first.panelSize > PanelSizeLimits.MINIMUM && members.length > PanelSizeLimits.MINIMUM;
    members.forEach((member) => AddPanelMember(list, member, canRemoveMember));
    declinedRows.forEach((member) => AddDeclinedMember(list, member));
    for (let seat = 0; seat < emptySeatCount; seat += 1) AddText(list, 'li', 'Empty seat: waiting for a replacement.', 'panel-member panel-empty');
    info.appendChild(list);

    const pickerArea = document.createElement('div');
    pickerArea.className = 'iv-answer';
    extra.appendChild(pickerArea);
    // I open the picker for the empty seat. The server answers for the panel's own date and time, so I send no date.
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

  // I draw HR's bookings: one card for each live panel, and the old one-row look for a phase that has no live panel
  // any more (cancelled or declined bookings). Bookings arrive newest first, and I keep that order.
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

  // I fill a dropdown with one option per different value, keeping the old choice when it is still there.
  function FillSelect(select, rows, valueKey, textKey) {
    const previous = select.value;
    const options = new Map(rows.map((row) => [String(row[valueKey]), row[textKey]]));
    select.replaceChildren(...Array.from(options, ([value, text]) => new Option(text, value)));
    if (options.has(previous)) select.value = previous;
  }

  // I list the candidates of the chosen vacancy and phase. Those waiting for an earlier phase cannot be ticked.
  function DrawBulkCandidates() {
    bulkAnswer.replaceChildren();
    bulkCandidates.replaceChildren();
    AddText(bulkCandidates, 'legend', 'Candidates');
    const rowsOfPhase = bulkRows.filter((row) => String(row.requestId) === bulkVacancy.value && String(row.phasePosition) === bulkPhase.value);
    // The panel size starts at the one the requisition suggests; HR may change it for the whole run.
    bulkPanelSize.value = String((rowsOfPhase[0] && rowsOfPhase[0].suggestedPanelSize) || PanelSizeLimits.MINIMUM);
    rowsOfPhase.forEach((row) => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = String(row.applicationId);
      box.disabled = Boolean(row.waitingFor);
      label.append(box, ' ' + row.label + (row.waitingFor ? ' (waiting for: ' + row.waitingFor + ')' : ''));
      bulkCandidates.appendChild(label);
    });
    if (!bulkRows.length) AddText(bulkCandidates, 'p', 'Nothing is waiting to be booked.', 'hint');
  }

  // The vacancy and phase chosen in "Plan several at once" live in the address (?vacancy=12&phase=2), so a reload keeps them.
  let addressBulkChoice = Surge.PageState.Read();
  function WriteBulkToAddress() {
    Surge.PageState.Replace({ vacancy: bulkVacancy.value, phase: bulkPhase.value });
  }

  // I refresh the phase list for the chosen vacancy.
  function DrawBulkPhases() {
    FillSelect(bulkPhase, bulkRows.filter((row) => String(row.requestId) === bulkVacancy.value), 'phasePosition', 'phaseName');
    // On the first fill only, a phase named in the address wins when this vacancy still has it.
    if (addressBulkChoice) {
      const wantedPhase = addressBulkChoice.get('phase');
      if (wantedPhase && Array.from(bulkPhase.options).some((option) => option.value === wantedPhase)) bulkPhase.value = wantedPhase;
      addressBulkChoice = null;
    }
    DrawBulkCandidates();
    WriteBulkToAddress();
  }

  // I refresh the whole bulk form from the phases that can be booked. Two vacancies can share a title, so I add the number.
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

  // I show the chosen days, each with a button that removes it.
  function DrawBulkDays() {
    bulkAnswer.replaceChildren();
    bulkDays.replaceChildren();
    Array.from(chosenDays).sort().forEach((day) => {
      AddButton(bulkDays, day + ' ×', async () => { chosenDays.delete(day); DrawBulkDays(); }, 'ghost small')
        .setAttribute('aria-label', 'Remove ' + day);
    });
  }

  // I show the plan and the candidates who could not be placed, with one button to book the plan.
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
      // The lists were just redrawn, which clears this area, so the results go in afterwards.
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

  // I reload both of HR's lists.
  async function LoadHrLists() {
    const [bookable, bookings] = await Promise.all([Surge.GetJson('/api/interviews/bookable'), Surge.GetJson('/api/interviews/bookings')]);
    bookableList.replaceChildren();
    bookingsList.replaceChildren();
    if (bookable.status !== 200 || bookings.status !== 200) {
      Surge.ShowRetryableError(status, 'I could not load the lists.', LoadHrLists);
      return;
    }
    LoadBulkForm(bookable.data.phases);
    bookable.data.phases.forEach(AddBookablePhase);
    DrawHrBookings(bookings.data.bookings);
    if (!bookable.data.phases.length) AddText(bookableList, 'p', 'Nothing is waiting to be booked.', 'hint');
    if (!bookings.data.bookings.length) AddText(bookingsList, 'p', 'No bookings yet.', 'hint');
  }

  // I draw one request for the interviewer, with Accept and Decline and an optional reason.
  function AddMyBooking(booking) {
    const { info, actions, extra } = StartBookingRow(booking, mineList);
    const meta = document.createElement('div');
    meta.className = 'booking-meta';
    AddBookingStatusChip(meta, booking.status);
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

  // I reload the interviewer's list.
  async function LoadMine() {
    const result = await Surge.GetJson('/api/interviews/mine');
    mineList.replaceChildren();
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(status, 'I could not load your interviews.', LoadMine);
      return;
    }
    result.data.bookings.forEach(AddMyBooking);
    if (!result.data.bookings.length) AddText(mineList, 'p', 'Nothing is waiting for you.', 'hint');
    // An accepted answer can unlock a pack, so I reload the packs after the list.
    await Surge.QuestionPacks.LoadReadablePacks(document.getElementById('packs-list'));
  }

  // I draw one criterion on the scoring sheet: its meaning, a score from 1 to 5, a note and a Save button.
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

  // I open the scoring sheet for one interview, with a row for each criterion of its phase.
  async function ShowScoringSheet(sheetArea, bookingId) {
    sheetArea.replaceChildren();
    const result = await Surge.GetJson('/api/interview-scores/mine/' + bookingId);
    if (result.status !== 200 || !result.data) return ShowError(result);
    status.textContent = '';
    if (result.data.stateMessage) AddText(sheetArea, 'p', result.data.stateMessage, 'hint');
    result.data.criteria.forEach((criterion) => AddCriterionEditor(sheetArea, bookingId, criterion, result.data));
  }

  // I draw one interview waiting for a score, with a button that opens its sheet.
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

  // I reload the interviews that are ready to score.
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

  // I show the signed-in person's messages, newest first, as plain text.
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

  // I show the panel that fits the signed-in person, then load it. The server checks the role again on every call.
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

  // The skeleton in the page stands in for the lists until the first load has finished, whether it worked or not.
  const loadingSkeleton = document.querySelector('.skeleton-list');
  Start().catch(() => { Surge.ShowRetryableError(status, 'I could not load this page.', Start); })
    .finally(() => { if (loadingSkeleton) loadingSkeleton.hidden = true; });
})();
