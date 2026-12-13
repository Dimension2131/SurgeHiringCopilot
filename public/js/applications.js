'use strict';

// I show only the current candidate's application status and never load CV contents into the browser.
(function InitialiseApplicationsPage() {
  const list = document.getElementById('applications-list');
  const error = document.getElementById('applications-error');
  const loading = document.getElementById('applications-loading');
  const interviewsList = document.getElementById('interviews-list');
  const interviewsStatus = document.getElementById('interviews-status');
  const messagesList = document.getElementById('messages-list');
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I add one status card using text nodes so job titles remain plain text.
  function AddApplication(application) {
    const card = document.createElement('article');
    card.className = 'panel-box application-card';
    const title = document.createElement('h2');
    title.textContent = application.jobTitle;
    const meta = document.createElement('p');
    meta.className = 'hint';
    meta.textContent = [application.location, application.seniority.toLowerCase()].filter(Boolean).join(' · ');
    const status = document.createElement('p');
    status.className = 'application-status';
    status.textContent = application.statusLabel;
    const date = document.createElement('p');
    date.className = 'hint';
    date.textContent = 'Submitted ' + new Date(application.submittedAt).toLocaleString();
    card.append(title, meta, status, date);
    list.appendChild(card);
  }

  // I add an element with plain text to a parent.
  function AddText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  // I draw one interview date with an Accept button until the candidate has accepted it. There is no reschedule.
  function AddInterview(interview) {
    const card = document.createElement('article');
    card.className = 'panel-box application-card';
    AddText(card, 'h3', interview.jobTitle + ' · ' + (interview.phaseName || 'Interview'));
    AddText(card, 'p', interview.interviewDate + ' at ' + interview.startTime + ' Sri Lanka time, ' + interview.durationMinutes + ' minutes');
    if (interview.candidateAcceptedAt) {
      AddText(card, 'p', 'You have accepted this date.', 'application-status');
    } else {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Accept this date';
      button.addEventListener('click', () => Surge.RunWithButtonDisabled(button, async () => {
        const result = await Surge.PostJson('/api/interviews/candidate/accept/' + interview.bookingId, {});
        if (result.status !== 200) interviewsStatus.textContent = (result.data && result.data.error) || 'I could not save that. Please try again.';
        await LoadInterviews();
      }));
      card.appendChild(button);
    }
    interviewsList.appendChild(card);
  }

  // I reload the candidate's interview dates.
  async function LoadInterviews() {
    const result = await Surge.GetJson('/api/interviews/candidate');
    interviewsList.replaceChildren();
    if (result.status !== 200 || !result.data) {
      interviewsStatus.textContent = 'Could not load your interviews. Please refresh.';
      return;
    }
    result.data.interviews.forEach(AddInterview);
    if (!result.data.interviews.length) interviewsStatus.textContent = 'No interview dates yet.';
  }

  // I show the candidate's messages, newest first, as plain text.
  async function LoadMessages() {
    const result = await Surge.GetJson('/api/messages');
    messagesList.replaceChildren();
    if (result.status !== 200 || !result.data) return;
    result.data.messages.forEach((message) => {
      const card = document.createElement('article');
      card.className = 'panel-box';
      AddText(card, 'h3', message.subject);
      AddText(card, 'p', message.body);
      AddText(card, 'p', new Date(message.createdAt).toLocaleString(), 'hint');
      messagesList.appendChild(card);
    });
    if (!result.data.messages.length) AddText(messagesList, 'p', 'No messages yet.', 'hint');
  }

  // I load the signed-in candidate's status list and display a clear empty state when there are no applications.
  async function LoadApplications() {
    const result = await Surge.GetJson('/api/applications');
    loading.hidden = true;
    list.setAttribute('aria-busy', 'false');
    if (result.status !== 200 || !result.data) {
      Surge.ShowText(error, result.data && result.data.error ? result.data.error : 'Could not load your applications. Please try again.');
      return;
    }
    if (!result.data.applications.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'You have not applied for any vacancies yet. Browse open vacancies to get started.';
      list.appendChild(empty);
      return;
    }
    result.data.applications.forEach(AddApplication);
  }

  LoadInterviews().catch(() => { interviewsStatus.textContent = 'Could not reach the server.'; });
  LoadMessages().catch(() => {});
  LoadApplications().catch(() => {
    loading.hidden = true;
    list.setAttribute('aria-busy', 'false');
    Surge.ShowText(error, 'Could not reach the server. Please refresh the page and try again.');
  });
}());
