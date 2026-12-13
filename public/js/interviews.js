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

  // I add a button that runs a piece of work with the button switched off while it runs.
  function AddButton(parent, label, work, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (className) button.className = className;
    button.addEventListener('click', () => Surge.RunWithButtonDisabled(button, work));
    parent.appendChild(button);
    return button;
  }

  // I add a labelled input and return it.
  function AddField(parent, labelText, type) {
    const label = document.createElement('label');
    label.textContent = labelText + ' ';
    const input = document.createElement('input');
    input.type = type;
    label.appendChild(input);
    parent.appendChild(label);
    return input;
  }

  // I describe a booking's date, time and phase in one line.
  function DescribeBooking(booking) {
    return booking.label + ' · ' + booking.jobTitle + ' · ' + (booking.phaseName || 'Phase ' + booking.phasePosition) + ' · ' + booking.interviewDate + ' ' + booking.startTime;
  }

  // I say what went wrong in the server's words.
  function ShowError(result) {
    status.textContent = (result.data && result.data.error) || 'I could not save that. Please try again.';
  }

  // I draw one phase HR can book, with date and time boxes, the suggestion and the Book button.
  function AddBookablePhase(phase) {
    const row = document.createElement('section');
    row.className = 'screening-row';
    AddText(row, 'p', phase.label + ' · ' + phase.jobTitle + ' · ' + phase.phaseName);
    if (phase.declinedCount > 0) AddText(row, 'p', phase.declinedCount + ' interviewer(s) declined this phase already. They are left out.', 'hint');
    const dateBox = AddField(row, 'Date', 'date');
    const timeBox = AddField(row, 'Start time', 'time');
    const answer = document.createElement('div');
    const slot = () => ({ applicationId: phase.applicationId, phasePosition: phase.phasePosition, requestedDate: dateBox.value, startTime: timeBox.value });

    AddButton(row, 'Get suggestion', async () => {
      answer.replaceChildren();
      const result = await Surge.PostJson('/api/interviews/suggest', slot());
      if (result.status !== 200 || !result.data) return ShowError(result);
      status.textContent = '';
      const suggestion = result.data.suggestion;
      suggestion.notes.forEach((note) => AddText(answer, 'p', note, 'hint'));
      if (suggestion.outcome === 'NOBODY') return;
      AddText(answer, 'p', suggestion.interviewerName + ' on ' + suggestion.interviewDate + ' at ' + suggestion.startTime + ' (' + suggestion.durationMinutes + ' minutes)');
      AddButton(answer, 'Book this interview', async () => {
        const booked = await Surge.PostJson('/api/interviews/book', Object.assign(slot(), { expectedInterviewerId: suggestion.interviewerId, expectedDate: suggestion.interviewDate }));
        if (booked.status !== 201) ShowError(booked);
        else Surge.ShowSuccessNotice('Interview booked.');
        await LoadHrLists();
      });
    });
    row.appendChild(answer);
    bookableList.appendChild(row);
  }

  // I turn a saved time (stored in UTC) into Sri Lanka time, because that is the time everyone on this page works in.
  function FormatSavedTime(savedAt) {
    return new Date(savedAt).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' });
  }

  // I add a button that shows HR the scores saved for one booking. HR can read them but not change them.
  function AddViewScoresButton(row, bookingId) {
    const answer = document.createElement('div');
    AddButton(row, 'View scores', async () => {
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
    }, 'ghost');
    row.appendChild(answer);
  }

  // I draw one booking in HR's list, with a Cancel button while it is still live.
  function AddHrBooking(booking) {
    const row = document.createElement('section');
    row.className = 'screening-row';
    AddText(row, 'p', DescribeBooking(booking) + ' · ' + booking.interviewerName + ' · ' + booking.status.toLowerCase() + (booking.candidateAcceptedAt ? ' · candidate accepted' : ''));
    if (booking.declineReason) AddText(row, 'p', 'Reason given: ' + booking.declineReason, 'hint');
    if (booking.status === 'ACCEPTED') AddViewScoresButton(row, booking.bookingId);
    if (booking.status === 'PENDING' || booking.status === 'ACCEPTED') {
      AddButton(row, 'Cancel booking', async () => {
        const result = await Surge.PostJson('/api/interviews/cancel/' + booking.bookingId, {});
        if (result.status !== 200) ShowError(result);
        else Surge.ShowSuccessNotice('Booking cancelled.');
        await LoadHrLists();
      }, 'ghost');
    }
    bookingsList.appendChild(row);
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
    const row = document.createElement('section');
    row.className = 'screening-row';
    AddText(row, 'p', DescribeBooking(booking) + ' · ' + booking.status.toLowerCase());
    if (booking.status === 'PENDING') {
      const reasonBox = AddField(row, 'Reason if declining (optional)', 'text');
      reasonBox.maxLength = 300;
      AddButton(row, 'Accept', async () => {
        const result = await Surge.PostJson('/api/interviews/accept/' + booking.bookingId, {});
        if (result.status !== 200) ShowError(result);
        else Surge.ShowSuccessNotice('Interview accepted.');
        await LoadMine();
      });
      AddButton(row, 'Decline', async () => {
        const result = await Surge.PostJson('/api/interviews/decline/' + booking.bookingId, { reason: reasonBox.value });
        if (result.status !== 200) ShowError(result);
        else Surge.ShowSuccessNotice('Interview declined.');
        await LoadMine();
      }, 'ghost');
    }
    mineList.appendChild(row);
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
    section.className = 'screening-row';
    AddText(section, 'p', criterion.name + ' · ' + (criterion.category === 'MUST_HAVE' ? 'must have' : 'nice to have') + ' · weight ' + criterion.weight);
    const meaning = document.createElement('details');
    AddText(meaning, 'summary', 'What each score means');
    criterion.scoreDescriptions.forEach((description, index) => AddText(meaning, 'p', (index + 1) + ': ' + description, 'hint'));
    section.appendChild(meaning);

    const scoreLabel = document.createElement('label');
    scoreLabel.textContent = 'Score ';
    const scoreBox = document.createElement('select');
    const placeholder = new Option('Choose', '');
    scoreBox.appendChild(placeholder);
    for (let value = sheet.scoreRange.min; value <= sheet.scoreRange.max; value += 1) scoreBox.appendChild(new Option(String(value), String(value)));
    scoreBox.value = criterion.score === null ? '' : String(criterion.score);
    scoreLabel.appendChild(scoreBox);
    section.appendChild(scoreLabel);

    const noteLabel = document.createElement('label');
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
    row.className = 'screening-row';
    AddText(row, 'p', DescribeBooking(interview) + ' · ' + interview.scoredCount + ' criteria scored');
    if (interview.stateMessage) AddText(row, 'p', interview.stateMessage, 'hint');
    const sheetArea = document.createElement('div');
    AddButton(row, 'Open scoring sheet', () => ShowScoringSheet(sheetArea, interview.bookingId));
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
      row.className = 'screening-row';
      AddText(row, 'p', message.subject);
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
