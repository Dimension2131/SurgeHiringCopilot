'use strict';

// I wire up the job requisitions page (the code still calls them "requests").
(function SetUpRequestsPage() {
  const RequestFormFields = ['jobTitle', 'jobRoleId', 'seniority', 'positions', 'targetStartDate', 'reason', 'templateId', 'hiringManagerId', 'location', 'workArrangement', 'jobDescription', 'comment'];

  const listView = document.getElementById('list-view');
  const formView = document.getElementById('form-view');
  const detailView = document.getElementById('detail-view');
  const pageError = document.getElementById('page-error');
  const pageTitle = document.getElementById('page-title');
  const requestForm = document.getElementById('request-form');
  const reviewForm = document.getElementById('review-form');
  const withdrawForm = document.getElementById('withdraw-form');

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  let signedInUser = null;
  let interviewTemplates = null;
  let jobRoles = null;
  let openRequest = null;
  let editingId = null;
  // I keep a message waiting to be shown on the list (for example "that requisition doesn't exist"), because
  // moving to the list clears the page error and the message would otherwise vanish straight away.
  let messageForList = null;

  // I create an element with a CSS class and some text. Text goes in with textContent (never innerHTML), so
  // anything a person typed is shown as plain text and can never run as code.
  function CreateElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (text !== undefined && text !== null) {
      element.textContent = text;
    }
    return element;
  }

  // I show one of the three sections (list, form or detail) and hide the other two, then put keyboard focus on
  // the page heading so screen reader users know the view changed.
  function ShowView(view) {
    listView.hidden = view !== listView;
    formView.hidden = view !== formView;
    detailView.hidden = view !== detailView;
    document.getElementById('new-request').hidden = !(view === listView && signedInUser && signedInUser.abilities.createRequests);
    pageTitle.focus();
  }

  // I show a message at the top of the page for things that go wrong while loading.
  function ShowPageError(message) {
    Surge.ShowText(pageError, message);
  }

  // I turn a YYYY-MM-DD date into the reader's own format (for example 5 Dec 2026).
  function FormatDate(text) {
    return new Date(text + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // I turn an ISO time from the server into the reader's own date and time, in their own time zone.
  function FormatTimestamp(iso) {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  // I build the coloured label that shows a requisition's status. The status is always written out in words,
  // so the meaning never depends on colour alone.
  function CreateStatusBadge(status, label) {
    return CreateElement('span', BadgeClass(status), label);
  }

  // I give the CSS class for a status badge, like "badge badge-requirements-analysis". Every underscore becomes a dash.
  function BadgeClass(status) {
    return 'badge badge-' + status.toLowerCase().replace(/_/g, '-');
  }

  // I remove every red message from a form and its fields, using the prefix to find each field's message
  // element (for example "jobTitle" finds "jobTitle-error"). I call it before showing fresh errors.
  function ClearFormErrors(prefixes, summaryId) {
    prefixes.forEach((name) => {
      const message = document.getElementById(name + '-error');
      if (message) {
        Surge.HideText(message);
      }
    });
    Surge.HideText(document.getElementById(summaryId));
  }

  // I show the server's per-field messages under the matching fields. "idFor" maps a field name from the
  // server to the id used on the page (they differ for the two smaller forms on the detail view).
  function ShowFieldErrors(errors, idFor, summaryId, summaryText) {
    let first = null;
    Object.keys(errors || {}).forEach((name) => {
      const message = document.getElementById(idFor(name) + '-error');
      if (message) {
        Surge.ShowText(message, errors[name]);
        first = first || document.getElementById(idFor(name));
      }
    });
    if (first) {
      first.focus();
    } else {
      Surge.ShowText(document.getElementById(summaryId), summaryText);
    }
  }

  // Says in words who runs a phase, from the kind stored on the template. I use it for the preview under the
  // template choice, where the real interviewers are not known yet (the detail page shows them by name).
  function DescribeInterviewerKind(kind) {
    if (kind === 'HR_RECRUITER') {
      return 'HR recruiter';
    }
    if (kind === 'HIRING_MANAGER') {
      return 'Hiring manager';
    }
    return 'Same job role, one level above the hire';
  }

  // Fills a numbered list with the phases of an interview template (for example 1. HR chat, 2. Assignment
  // project), including who runs each one. The detail page's phases already say who runs them and by name
  // ("runBy", "people", "note"); the preview under the template choice only has the kind, so I fall back to it.
  function RenderPhases(listElement, phases) {
    listElement.replaceChildren();
    phases.forEach((phase) => {
      const item = document.createElement('li');
      item.appendChild(CreateElement('span', 'phase-name', phase.name));
      item.appendChild(CreateElement('span', 'phase-description', ' - ' + phase.description));
      const runBy = phase.runBy || DescribeInterviewerKind(phase.interviewerKind);
      const people = phase.people && phase.people.length > 0 ? ': ' + phase.people.join(', ') : '';
      item.appendChild(CreateElement('span', 'phase-runby', 'Run by ' + runBy + people));
      if (phase.note) {
        item.appendChild(CreateElement('span', 'phase-note', phase.note));
      }
      listElement.appendChild(item);
    });
  }

  // I load the interview templates once and keep them in memory, so opening the form again does not ask the
  // server every time. I return false (and show a message) if they could not be loaded, because a requisition
  // cannot be made without choosing a template.
  async function LoadInterviewTemplates() {
    if (interviewTemplates) {
      return true;
    }
    const result = await Surge.GetJson('/api/interview-templates');
    if (result.status !== 200) {
      ShowPageError("We couldn't load the interview templates. Please refresh the page.");
      return false;
    }
    interviewTemplates = result.data.templates;
    return true;
  }

  // Loads the job roles that can be chosen and fills the job role dropdown. I load them every time the form
  // opens (not just once), because HR may have added a new job role since the page was first loaded.
  async function LoadJobRoles() {
    const result = await Surge.GetJson('/api/job-roles');
    if (result.status !== 200) {
      ShowPageError("We couldn't load the job roles. Please refresh the page.");
      return false;
    }
    jobRoles = result.data.jobRoles;
    const select = document.getElementById('jobRoleId');
    select.replaceChildren(CreateElement('option', '', 'Choose one'));
    select.firstChild.value = '';
    jobRoles.forEach((jobRole) => {
      const option = CreateElement('option', '', jobRole.name);
      option.value = String(jobRole.id);
      select.appendChild(option);
    });
    return true;
  }

  // I load the hiring managers a Project Leader can name and fill the dropdown. The first choice, "Me", has an
  // empty value, which the server reads as "I am the hiring manager". I load them every time the form opens, in
  // case IT has added or switched off a hiring manager since the page was first loaded.
  async function LoadHiringManagers() {
    const result = await Surge.GetJson('/api/requests/hiring-managers');
    if (result.status !== 200) {
      ShowPageError("We couldn't load the hiring managers. Please refresh the page.");
      return false;
    }
    const select = document.getElementById('hiringManagerId');
    select.replaceChildren(CreateElement('option', '', 'Me (the default)'));
    select.firstChild.value = '';
    result.data.hiringManagers.forEach((manager) => {
      const option = CreateElement('option', '', manager.displayName);
      option.value = String(manager.id);
      select.appendChild(option);
    });
    return true;
  }

  // I rebuild the template dropdown so it lists only the templates that fit the job role and seniority chosen
  // above it (a template with no job role, or no seniority, fits any). I keep the current choice if that
  // template still fits, and if exactly one template fits I pick that one, so most requisitions need no extra
  // click. "preferredId" lets the edit form say which template was saved on the requisition.
  function ShowMatchingTemplates(preferredId) {
    const select = document.getElementById('templateId');
    const jobRoleId = document.getElementById('jobRoleId').value;
    const seniority = document.getElementById('seniority').value;
    const previous = preferredId !== undefined ? preferredId : select.value;

    select.replaceChildren();
    if (!jobRoleId || !seniority) {
      const placeholder = CreateElement('option', '', 'Choose a job role and seniority first');
      placeholder.value = '';
      select.appendChild(placeholder);
      ShowTemplatePreview();
      return;
    }

    const matching = (interviewTemplates || []).filter((template) =>
      (!template.seniority || template.seniority === seniority) &&
      (!template.jobRoleId || String(template.jobRoleId) === jobRoleId));
    const placeholder = CreateElement('option', '', matching.length === 0 ? 'No template fits this combination' : 'Choose one');
    placeholder.value = '';
    select.appendChild(placeholder);
    matching.forEach((template) => {
      const option = CreateElement('option', '', template.name);
      option.value = String(template.id);
      select.appendChild(option);
    });

    const stillFits = matching.some((template) => String(template.id) === previous);
    select.value = stillFits ? previous : (matching.length === 1 ? String(matching[0].id) : '');
    ShowTemplatePreview();
  }

  // I show the phases of whichever template is chosen in the dropdown, so the Project Leader can see what
  // candidates will go through before submitting. I hide the list again if nothing is chosen.
  function ShowTemplatePreview() {
    const preview = document.getElementById('template-preview');
    const chosen = (interviewTemplates || []).find((template) => String(template.id) === document.getElementById('templateId').value);
    preview.hidden = !chosen;
    if (chosen) {
      RenderPhases(preview, chosen.phases);
    }
  }

  // I ask the server who is signed in, fill in the name and role in the top bar and remember what they may do.
  // If nobody is signed in the person goes back to the sign-in page.
  async function LoadSignedInUser() {
    const result = await Surge.GetJson('/api/auth/me');
    if (result.status === 401) {
      window.location.replace('/');
      return false;
    }
    signedInUser = result.data.user;
    document.getElementById('user-name').textContent = signedInUser.displayName;
    document.getElementById('user-role').textContent = signedInUser.roleLabel;
    return true;
  }

  // I load the requisitions this person may see and show them in the list, with a sentence at the top that
  // explains what they are looking at for their role.
  async function ShowList() {
    Surge.HideText(pageError);
    if (messageForList) {
      ShowPageError(messageForList);
      messageForList = null;
    }
    const lead = document.getElementById('page-lead');
    if (signedInUser.abilities.createRequests) {
      lead.textContent = 'Ask for new people for your team and follow each job requisition until the role is filled.';
    } else if (signedInUser.abilities.reviewRequests) {
      lead.textContent = 'Check each job requisition has enough to work with: send it back for more information or move it on to requirements analysis.';
    } else if (signedInUser.role === 'HIRING_MANAGER') {
      lead.textContent = 'The job requisitions that name you as hiring manager. You can look but not change anything.';
    } else {
      lead.textContent = 'Every job requisition and where it stands. You can look but not change anything.';
    }
    ShowView(listView);

    const result = await Surge.GetJson('/api/requests');
    if (result.status === 403) {
      window.location.replace('/no-access');
      return;
    }
    if (result.status !== 200) {
      ShowPageError('Something went wrong loading the job requisitions. Please refresh the page.');
      return;
    }
    RenderList(result.data.requests);
  }

  // I fill the table with one row per requisition. The job title is a real link to the detail view, so it
  // works with the keyboard too. When there are none I show a friendly message instead of an empty table.
  function RenderList(requests) {
    const table = document.getElementById('request-table');
    const empty = document.getElementById('empty-state');
    const rows = document.getElementById('request-rows');
    const showRequester = !signedInUser.abilities.createRequests;
    rows.replaceChildren();
    document.getElementById('requester-heading').hidden = !showRequester;

    table.hidden = requests.length === 0;
    empty.hidden = requests.length !== 0;
    if (signedInUser.abilities.createRequests) {
      empty.textContent = "You haven't made any job requisitions yet. Choose New job requisition to ask for your first hire.";
    } else if (signedInUser.role === 'HIRING_MANAGER') {
      empty.textContent = 'No job requisition names you as hiring manager yet.';
    } else {
      empty.textContent = 'There are no job requisitions yet.';
    }

    requests.forEach((request) => {
      const row = document.createElement('tr');
      row.appendChild(CreateElement('td', '', request.reference));
      const titleCell = document.createElement('td');
      const link = CreateElement('a', '', request.jobTitle);
      link.href = '#' + request.id;
      titleCell.appendChild(link);
      row.appendChild(titleCell);
      row.appendChild(CreateElement('td', '', request.jobRoleName));
      row.appendChild(CreateElement('td', 'number', request.positions));
      if (showRequester) {
        row.appendChild(CreateElement('td', '', request.requesterName));
      }
      const statusCell = document.createElement('td');
      statusCell.appendChild(CreateStatusBadge(request.status, request.statusLabel));
      row.appendChild(statusCell);
      row.appendChild(CreateElement('td', '', FormatTimestamp(request.updatedAt)));
      rows.appendChild(row);
    });
  }

  // Loads one requisition and shows it in the detail view. If it does not exist (or is not theirs to see) the
  // server says 404, and I send the person back to the list with a message. When HR opens a submitted one,
  // I first ask the server to move it to In review (the agreed "starts when HR opens it" rule) and load it again,
  // so HR sees the review buttons straight away and the Project Leader can no longer edit it underneath them.
  async function ShowDetail(id) {
    Surge.HideText(pageError);
    let result = await Surge.GetJson('/api/requests/' + id);
    if (result.status === 200 && result.data.allowedActions.startsReviewOnOpen) {
      await Surge.PostJson('/api/requests/' + id + '/start-review', {});
      result = await Surge.GetJson('/api/requests/' + id);
    }
    if (result.status === 404 || result.status === 403) {
      messageForList = "That job requisition doesn't exist or isn't yours to see.";
      window.location.hash = '';
      return;
    }
    if (result.status !== 200) {
      ShowPageError('Something went wrong loading that job requisition. Please try again.');
      return;
    }
    openRequest = result.data;
    RenderDetail(result.data);
    ShowView(detailView);
  }

  // I fill the facts list (job role, people, reason and so on) for the detail view.
  function RenderFacts(request) {
    const facts = document.getElementById('detail-facts');
    facts.replaceChildren();
    [
      ['Requested by', request.requesterName],
      ['Job role', request.jobRoleName],
      ['Hiring manager', request.hiringManagerName + (request.hiringManagerIsRequester ? ' (the requester)' : '')],
      ['People needed', String(request.positions)],
      ['Reason', request.reasonLabel],
      ['Seniority', request.seniorityLabel],
      ['Interview template', request.templateName],
      ['Work location', request.location + ' (' + request.workArrangementLabel + ')'],
      ['Target start', FormatDate(request.targetStartDate)],
      ['Submitted', FormatTimestamp(request.createdAt)],
    ].forEach(([term, value]) => {
      const group = document.createElement('div');
      group.appendChild(CreateElement('dt', '', term));
      group.appendChild(CreateElement('dd', '', value));
      facts.appendChild(group);
    });
  }

  // This is what I say for each kind of history entry, after the person's name and role. DESCRIPTION_EDITED
  // and STATUS_CHANGED only appear on requisitions from before Phase 1; I keep them so old history still reads
  // well.
  const HistoryWording = {
    SUBMITTED: 'submitted the job requisition',
    EDITED: 'edited the job requisition',
    RESUBMITTED: 'edited the job requisition and sent it back to HR',
    REVIEW_STARTED: 'opened the job requisition and started the review',
    SENT_BACK: 'sent the job requisition back for more information',
    PROCEEDED: 'moved the job requisition on to requirements analysis',
    WITHDRAWN: 'withdrew the job requisition',
    DESCRIPTION_EDITED: 'edited the job description',
  };

  // I write one history entry in plain words, such as "Priya (HR / recruiter) sent the job requisition back for
  // more information". Anything without its own wording falls back to naming the two statuses.
  function DescribeHistoryEntry(entry) {
    const who = entry.actorName + ' (' + entry.actorRoleLabel + ') ';
    if (HistoryWording[entry.eventType]) {
      return who + HistoryWording[entry.eventType];
    }
    return who + 'changed the status from ' + entry.fromStatusLabel + ' to ' + entry.toStatusLabel;
  }

  // I fill the history list, oldest first, with the time and any note that went with each step.
  function RenderHistory(history) {
    const list = document.getElementById('detail-history');
    list.replaceChildren();
    history.forEach((entry) => {
      const item = document.createElement('li');
      item.appendChild(CreateElement('p', 'history-line', DescribeHistoryEntry(entry)));
      item.appendChild(CreateElement('p', 'history-time', FormatTimestamp(entry.createdAt)));
      if (entry.comment) {
        item.appendChild(CreateElement('p', 'history-note', entry.comment));
      }
      list.appendChild(item);
    });
  }

  // I fill the whole detail view and decide which action panels to show. The panels come from the server's
  // "allowedActions" for this person and this status; the server checks the same rules again whenever someone
  // actually uses one.
  function RenderDetail(data) {
    const request = data.request;
    const actions = data.allowedActions;
    document.getElementById('detail-title').textContent = request.reference + ': ' + request.jobTitle;
    const badge = document.getElementById('detail-status');
    badge.className = BadgeClass(request.status);
    badge.textContent = request.statusLabel;
    RenderFacts(request);
    RenderPhases(document.getElementById('detail-phases'), data.phases);
    document.getElementById('detail-template-note').textContent =
      'Shortlisted candidates for this role go through these phases, in this order (' + request.templateName + ' template).';

    document.getElementById('detail-actions').hidden = !actions.canEdit;
    document.getElementById('edit-request').textContent = request.status === 'NEEDS_INFO' ? 'Edit and resubmit' : 'Edit job requisition';

    // Only requisitions from before Phase 1 can have an HR edit, so I show the note only for those. New ones show
    // the Project Leader's text.
    document.getElementById('detail-description').textContent = request.jobDescription;
    const note = document.getElementById('description-note');
    note.hidden = !request.descriptionWasEdited;
    note.textContent = "HR edited this job description in an earlier version of the app. The Project Leader's original draft is kept below.";
    document.getElementById('original-draft').hidden = !request.descriptionWasEdited;
    document.getElementById('detail-original').textContent = request.originalDescription;

    reviewForm.hidden = !(actions.canSendBack || actions.canProceed);
    document.getElementById('send-back').hidden = !actions.canSendBack;
    document.getElementById('proceed').hidden = !actions.canProceed;
    document.getElementById('review-comment').value = '';
    ClearFormErrors(['review-comment'], 'review-form-error');

    withdrawForm.hidden = !actions.canWithdraw;
    document.getElementById('withdraw-comment').value = '';
    document.getElementById('withdraw-confirm').checked = false;
    document.getElementById('withdraw-submit').disabled = true;
    ClearFormErrors(['withdraw-comment'], 'withdraw-form-error');

    RenderHistory(data.history);
  }

  // I pick the saved hiring manager in the dropdown. "Me" (the empty choice) stands for the Project Leader. If
  // the saved person is no longer in the list (IT switched them off), I add them back by name, so saving an
  // edit does not quietly hand the requisition back to the Project Leader.
  function SelectHiringManager(request) {
    const select = document.getElementById('hiringManagerId');
    if (!request || request.hiringManagerIsRequester) {
      select.value = '';
      return;
    }
    const savedValue = String(request.hiringManagerId);
    if (!Array.from(select.options).some((option) => option.value === savedValue)) {
      const option = CreateElement('option', '', request.hiringManagerName);
      option.value = savedValue;
      select.appendChild(option);
    }
    select.value = savedValue;
  }

  // I open the requisition form. With no requisition it is a blank "new requisition" form. With one it is the
  // edit form, filled in with the current values and with the optional note to HR shown.
  async function ShowForm(request) {
    Surge.HideText(pageError);
    if (!(await LoadInterviewTemplates()) || !(await LoadJobRoles()) || !(await LoadHiringManagers())) {
      return;
    }
    editingId = request ? request.id : null;
    const isResubmit = request && request.status === 'NEEDS_INFO';
    document.getElementById('form-title').textContent = request ? 'Edit ' + request.reference : 'New job requisition';
    document.getElementById('form-intro').textContent = request
      ? (isResubmit ? 'HR asked for more information. Update the job requisition and send it back.' : 'You can change this job requisition until HR opens it.')
      : 'Tell HR who you need and why. You can edit the job requisition until HR opens it.';
    document.getElementById('form-submit').textContent = isResubmit ? 'Resubmit job requisition' : (request ? 'Save changes' : 'Submit job requisition');
    document.getElementById('comment-field').hidden = !request;
    document.getElementById('form-back').href = request ? '#' + request.id : '#';
    ClearFormErrors(RequestFormFields, 'form-error');

    RequestFormFields.forEach((name) => {
      const input = document.getElementById(name);
      input.value = request && request[name] !== undefined ? request[name] : '';
    });
    ShowMatchingTemplates(request ? String(request.templateId) : '');
    SelectHiringManager(request);
    if (!request) {
      document.getElementById('targetStartDate').min = new Date().toISOString().slice(0, 10);
    }
    ShowView(formView);
  }

  // I send the requisition form. A new requisition is created with POST and an edit uses PATCH. On success the
  // person lands on its detail page; on a validation problem the server's messages appear by each field.
  async function SubmitRequestForm(event) {
    event.preventDefault();
    ClearFormErrors(RequestFormFields, 'form-error');
    const payload = {};
    RequestFormFields.forEach((name) => { payload[name] = document.getElementById(name).value; });

    const button = document.getElementById('form-submit');
    button.disabled = true;
    try {
      const result = editingId
        ? await Surge.SendJson('PATCH', '/api/requests/' + editingId, payload)
        : await Surge.SendJson('POST', '/api/requests', payload);
      if (result.status === 200 || result.status === 201) {
        window.location.hash = '#' + (editingId || result.data.id);
      } else if (result.data && result.data.fields) {
        ShowFieldErrors(result.data.fields, (name) => name, 'form-error', result.data.error);
      } else {
        Surge.ShowText(document.getElementById('form-error'), (result.data && result.data.error) || 'Something went wrong. Please try again.');
      }
    } catch (error) {
      Surge.ShowText(document.getElementById('form-error'), "We couldn't reach the server. Please check your connection and try again.");
    } finally {
      button.disabled = false;
    }
  }

  // I send a note-carrying action (send back, proceed or withdraw) for the open requisition. On success I
  // reload the detail page to show the new status and history; otherwise the server's message appears under
  // the note or at the bottom of the form. If someone else acted first, the server's message explains.
  async function SendNoteAction(action, noteId, errorId) {
    ClearFormErrors([noteId], errorId);
    const result = await Surge.PostJson('/api/requests/' + openRequest.request.id + '/' + action, {
      comment: document.getElementById(noteId).value,
    });
    if (result.status === 200) {
      await ShowDetail(openRequest.request.id);
    } else if (result.data && result.data.fields) {
      ShowFieldErrors(result.data.fields, () => noteId, errorId, result.data.error);
    } else {
      Surge.ShowText(document.getElementById(errorId), (result.data && result.data.error) || 'Something went wrong. Please try again.');
    }
  }

  // I run this when HR presses "Send back" or "Proceed". Both buttons submit the same form; the button's value
  // says which. The button is switched off while this runs, so a double click can't send the step twice.
  async function SubmitReviewForm(event) {
    event.preventDefault();
    const action = event.submitter && event.submitter.value === 'proceed' ? 'proceed' : 'send-back';
    await Surge.RunWithButtonDisabled(event.submitter, () => SendNoteAction(action, 'review-comment', 'review-form-error'));
  }

  // I run this when the Project Leader has confirmed and pressed "Withdraw".
  async function SubmitWithdrawForm(event) {
    event.preventDefault();
    if (!document.getElementById('withdraw-confirm').checked) {
      return;
    }
    await Surge.RunWithButtonDisabled(event.submitter, () => SendNoteAction('withdraw', 'withdraw-comment', 'withdraw-form-error'));
  }

  // I decide what to show from the part of the address after #: nothing means the list, "new" the blank form,
  // "edit-12" the edit form for requisition 12 and "12" the detail of requisition 12. I run it on load and every
  // time the address changes (including the Back button).
  async function ShowViewForAddress() {
    const part = window.location.hash.replace(/^#/, '');
    if (part === 'new' && signedInUser.abilities.createRequests) {
      await ShowForm(null);
    } else if (/^edit-[0-9]{1,9}$/.test(part)) {
      const id = part.slice(5);
      const result = await Surge.GetJson('/api/requests/' + id);
      if (result.status === 200 && result.data.allowedActions.canEdit) {
        await ShowForm(result.data.request);
      } else {
        window.location.hash = '#' + id;
      }
    } else if (/^[0-9]{1,9}$/.test(part)) {
      await ShowDetail(part);
    } else {
      await ShowList();
    }
  }

  // I sign the person out and return to the sign-in page, even if the request itself fails.
  async function SignOut() {
    try {
      await Surge.PostJson('/api/auth/logout', {});
    } finally {
      window.location.replace('/');
    }
  }

  // I connect the buttons, dropdowns and forms to the functions above, then load the person and show the view
  // for the address.
  document.getElementById('new-request').addEventListener('click', () => { window.location.hash = '#new'; });
  document.getElementById('edit-request').addEventListener('click', () => { window.location.hash = '#edit-' + openRequest.request.id; });
  document.getElementById('form-cancel').addEventListener('click', () => { window.location.hash = editingId ? '#' + editingId : ''; });
  document.getElementById('withdraw-confirm').addEventListener('change', (event) => {
    document.getElementById('withdraw-submit').disabled = !event.target.checked;
  });
  document.getElementById('templateId').addEventListener('change', ShowTemplatePreview);
  document.getElementById('jobRoleId').addEventListener('change', () => ShowMatchingTemplates());
  document.getElementById('seniority').addEventListener('change', () => ShowMatchingTemplates());
  document.getElementById('signout').addEventListener('click', SignOut);
  Surge.SetUpEnterToAdvance(requestForm);
  requestForm.addEventListener('submit', SubmitRequestForm);
  reviewForm.addEventListener('submit', SubmitReviewForm);
  withdrawForm.addEventListener('submit', SubmitWithdrawForm);
  window.addEventListener('hashchange', ShowViewForAddress);

  LoadSignedInUser()
    .then((signedIn) => (signedIn ? ShowViewForAddress() : null))
    .catch(() => ShowPageError('Something went wrong loading this page. Please refresh.'));
})();
