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

  // The four steps a candidate sees. They come from the stage the server sends, which follows the same neutral rule as the
  // status label, so a step can never show a decision before HR has sent it.
  const TimelineSteps = ['Submitted', 'Screening', 'Interview', 'Decision'];
  const StateWords = { done: 'Done', current: 'In progress', upcoming: 'Up next', skipped: 'Not needed' };
  // The wording for "what happens next" is plain on purpose and promises no dates.
  const NextLines = {
    RECEIVED: 'We have your CV and will check it against what the role needs. You do not need to do anything.',
    UNDER_REVIEW: 'The hiring team is looking at your application. We will put any update in Messages on this page.',
    INTERVIEW: 'Your interview is booked. The decision will appear on this page after it.',
    HIRED: 'HR will contact you directly about the next step.',
    NOT_SELECTED: 'This application is closed. You can look at other open vacancies.',
    CLOSED: 'This vacancy is closed. You can look at other open vacancies.',
  };
  let candidateInterviews = [];

  // I match an application to a confirmed interview. The interview list already shows this candidate their own dates.
  function HasInterview(application) {
    return candidateInterviews.some((interview) => (interview.applicationId && interview.applicationId === application.id)
      || (!interview.applicationId && interview.jobTitle === application.jobTitle));
  }

  // I decide each step's state from the stage and from whether an interview is booked.
  function TimelineStates(application) {
    const hasInterview = HasInterview(application);
    switch (application.stage) {
      case 'UNDER_REVIEW':
        return hasInterview ? ['done', 'done', 'current', 'upcoming'] : ['done', 'current', 'upcoming', 'upcoming'];
      case 'HIRED':
      case 'NOT_SELECTED':
        return ['done', 'done', hasInterview ? 'done' : 'skipped', 'done'];
      case 'CLOSED':
        return ['done', 'skipped', 'skipped', 'done'];
      default:
        return ['done', 'current', 'upcoming', 'upcoming'];
    }
  }

  // I draw the four steps as a list, with a word for each state so the state never rests on colour alone.
  function BuildTimeline(application) {
    const states = TimelineStates(application);
    const steps = document.createElement('ol');
    steps.className = 'timeline';
    steps.setAttribute('aria-label', 'Progress of this application');
    TimelineSteps.forEach((name, index) => {
      const step = document.createElement('li');
      step.className = 'timeline-step is-' + states[index];
      if (states[index] === 'current') step.setAttribute('aria-current', 'step');
      const label = document.createElement('span');
      label.className = 'timeline-name';
      label.textContent = name;
      const word = document.createElement('span');
      word.className = 'timeline-state';
      word.textContent = StateWords[states[index]];
      step.append(label, word);
      steps.appendChild(step);
    });
    return steps;
  }

  // I pick the one "what happens next" line.
  function NextLineFor(application) {
    if (application.stage === 'UNDER_REVIEW' && HasInterview(application)) return NextLines.INTERVIEW;
    return NextLines[application.stage] || NextLines.RECEIVED;
  }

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
    if (application.stage) {
      card.appendChild(BuildTimeline(application));
      const next = document.createElement('p');
      next.className = 'next-step';
      const lead = document.createElement('strong');
      lead.textContent = 'What happens next. ';
      next.append(lead, NextLineFor(application));
      card.appendChild(next);
    }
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

  // I draw one confirmed interview date. The candidate has nothing to answer.
  function AddInterview(interview) {
    const card = document.createElement('article');
    card.className = 'panel-box application-card';
    AddText(card, 'h3', interview.jobTitle + ' · ' + (interview.phaseName || 'Interview'));
    AddText(card, 'p', interview.interviewDate + ' at ' + interview.startTime + ' Sri Lanka time, ' + interview.durationMinutes + ' minutes');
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
    candidateInterviews = result.data.interviews;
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

  // I show the one clear next step for a candidate whose email is not verified yet. The server refuses the list until then.
  function ShowUnverifiedState() {
    const panel = document.createElement('div');
    panel.className = 'empty-results empty-state';
    const body = document.createElement('div');
    const heading = document.createElement('h2');
    heading.textContent = 'Verify your email to see your applications';
    const text = document.createElement('p');
    text.textContent = 'We sent a verification link to your email address when you registered. Open it, then come back to this page.';
    const message = document.createElement('p');
    message.className = 'hint';
    message.setAttribute('role', 'status');
    message.hidden = true;
    body.append(heading, text, message);
    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'primary';
    send.textContent = 'Send a new link';
    send.addEventListener('click', () => Surge.ResendVerification(send, message));
    panel.append(body, send);
    list.replaceChildren(panel);
    // The interview and message lists need a verified email too, so I hide them instead of showing "could not load".
    [interviewsList, messagesList].forEach((element) => { if (element.parentElement) element.parentElement.hidden = true; });
  }

  // I show a real empty state with the one action that makes sense: look at the open vacancies.
  function ShowNoApplications() {
    const panel = document.createElement('div');
    panel.className = 'empty-results empty-state';
    const body = document.createElement('div');
    const heading = document.createElement('h2');
    heading.textContent = 'No applications yet';
    const text = document.createElement('p');
    text.textContent = 'When you apply for a vacancy, you can follow it here.';
    body.append(heading, text);
    const link = document.createElement('a');
    link.className = 'button-link primary-link';
    link.href = '/vacancies';
    link.textContent = 'Browse vacancies';
    panel.append(body, link);
    list.replaceChildren(panel);
  }

  // I load the signed-in candidate's status list and display a clear empty state when there are no applications.
  async function LoadApplications() {
    const result = await Surge.GetJson('/api/applications');
    loading.hidden = true;
    list.setAttribute('aria-busy', 'false');
    if (result.status === 403 && result.data && result.data.code === 'EMAIL_NOT_VERIFIED') {
      Surge.HideText(error);
      ShowUnverifiedState();
      return;
    }
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(error, result.data && result.data.error ? result.data.error : 'Could not load your applications. Please try again.',
        Surge.IsRetryableStatus(result.status) ? RetryLoadApplications : null);
      return;
    }
    list.replaceChildren();
    if (!result.data.applications.length) {
      ShowNoApplications();
      return;
    }
    result.data.applications.forEach(AddApplication);
  }

  // I run the applications load again for the Retry button, with the loading line showing while it runs.
  async function RetryLoadApplications() {
    loading.hidden = false;
    list.setAttribute('aria-busy', 'true');
    try {
      await LoadApplications();
    } catch (loadError) {
      loading.hidden = true;
      list.setAttribute('aria-busy', 'false');
      Surge.ShowRetryableError(error, 'Could not reach the server. Please try again.', RetryLoadApplications);
    }
  }

  // The timeline needs the interview dates, so applications draw after the interview list has answered (or failed).
  const interviewsDone = LoadInterviews().catch(() => { interviewsStatus.textContent = 'Could not reach the server.'; });
  LoadMessages().catch(() => {});
  interviewsDone.then(() => LoadApplications()).catch(() => {
    loading.hidden = true;
    list.setAttribute('aria-busy', 'false');
    Surge.ShowRetryableError(error, 'Could not reach the server. Please try again.', RetryLoadApplications);
  });
}());
