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
  Surge.SetUpBackButtonProtection({ signedInPage: true });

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

  // I draw one phase HR can book as a card: who and what at the top, date and time side by side, then the
  // suggestion and the Book button once HR asks for it.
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
    const fields = document.createElement('div');
    fields.className = 'iv-fields';
    const dateBox = AddField(fields, 'Date', 'date');
    const timeBox = AddField(fields, 'Start time', 'time');
    card.appendChild(fields);
    const answer = document.createElement('div');
    answer.className = 'iv-answer';
    answer.setAttribute('aria-live', 'polite');
    const slot = () => ({ applicationId: phase.applicationId, phasePosition: phase.phasePosition, requestedDate: dateBox.value, startTime: timeBox.value });

    const actions = document.createElement('div');
    actions.className = 'iv-card-actions';
    AddButton(actions, 'Get suggestion', async () => {
      answer.replaceChildren();
      const result = await Surge.PostJson('/api/interviews/suggest', slot());
      if (result.status !== 200 || !result.data) return ShowError(result);
      status.textContent = '';
      const suggestion = result.data.suggestion;
      suggestion.notes.forEach((note) => AddText(answer, 'p', note, 'hint'));
      if (suggestion.outcome === 'NOBODY') return;
      const suggestionBox = document.createElement('div');
      suggestionBox.className = 'iv-suggestion';
      AddText(suggestionBox, 'p', suggestion.interviewerName + ' on ' + suggestion.interviewDate + ' at ' + suggestion.startTime + ' (' + suggestion.durationMinutes + ' minutes)');
      AddButton(suggestionBox, 'Book this interview', async () => {
        const booked = await Surge.PostJson('/api/interviews/book', Object.assign(slot(), { expectedInterviewerId: suggestion.interviewerId, expectedDate: suggestion.interviewDate }));
        if (booked.status !== 201) ShowError(booked);
        else Surge.ShowSuccessNotice('Interview booked.');
        await LoadHrLists();
      });
      answer.appendChild(suggestionBox);
    }, 'ghost small');
    card.appendChild(actions);
    card.appendChild(answer);
    bookableList.appendChild(card);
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
    if (booking.candidateAcceptedAt) AddText(meta, 'span', 'candidate accepted', 'badge badge-booking-accepted');
    info.appendChild(meta);
    if (booking.declineReason) AddText(info, 'p', 'Reason given: ' + booking.declineReason, 'hint');
    if (booking.status === 'ACCEPTED') AddViewScoresButton(actions, extra, booking.bookingId);
    if (booking.status === 'PENDING' || booking.status === 'ACCEPTED') {
      AddButton(actions, 'Cancel booking', async () => {
        const result = await Surge.PostJson('/api/interviews/cancel/' + booking.bookingId, {});
        if (result.status !== 200) ShowError(result);
        else Surge.ShowSuccessNotice('Booking cancelled.');
        await LoadHrLists();
      }, 'ghost small danger');
    }
  }

  // I reload both of HR's lists.
  async function LoadHrLists() {
    const [bookable, bookings] = await Promise.all([Surge.GetJson('/api/interviews/bookable'), Surge.GetJson('/api/interviews/bookings')]);
    bookableList.replaceChildren();
    bookingsList.replaceChildren();
    if (bookable.status !== 200 || bookings.status !== 200) {
      status.textContent = 'I could not load the lists. Please refresh.';
      return;
    }
    bookable.data.phases.forEach(AddBookablePhase);
    bookings.data.bookings.forEach(AddHrBooking);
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
      status.textContent = 'I could not load your interviews. Please refresh.';
      return;
    }
    result.data.bookings.forEach(AddMyBooking);
    if (!result.data.bookings.length) AddText(mineList, 'p', 'Nothing is waiting for you.', 'hint');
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
      status.textContent = 'I could not load your interviews to score. Please refresh.';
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
    status.textContent = '';
    LoadMessages().catch(() => {});
    if (user.abilities.bookInterviews) {
      hrPanel.hidden = false;
      await LoadHrLists();
    } else if (user.abilities.respondToInterviews) {
      interviewerPanel.hidden = false;
      await LoadMine();
      await LoadScoreList();
    }
  }

  Start().catch(() => { status.textContent = 'I could not load this page. Please refresh.'; });
})();
