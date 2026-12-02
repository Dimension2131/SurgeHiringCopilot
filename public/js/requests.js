'use strict';

// Wires up the hiring requests page. One page does three jobs, switched by the part of the address after
// the # sign: the list of requests ("#"), the form for a new or edited request ("#new" or "#edit-12"),
// and the detail of one request ("#12"). Using the address means the Back button works as people expect.
(function SetUpRequestsPage() {
  const RequestFormFields = ['jobTitle', 'jobRoleId', 'seniority', 'team', 'positions', 'targetStartDate', 'reason', 'templateId', 'location', 'workArrangement', 'jobDescription', 'comment'];

  const listView = document.getElementById('list-view');
  const formView = document.getElementById('form-view');
  const detailView = document.getElementById('detail-view');
  const pageError = document.getElementById('page-error');
  const pageTitle = document.getElementById('page-title');
  const requestForm = document.getElementById('request-form');
  const descriptionForm = document.getElementById('description-form');
  const statusForm = document.getElementById('status-form');

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  let signedInUser = null;
  let interviewTemplates = null;
  let jobRoles = null;
  let openRequest = null;
  let editingId = null;
  // A message waiting to be shown on the list (for example "that request doesn't exist"), because moving
  // to the list clears the page error and the message would otherwise vanish straight away.
  let messageForList = null;

  // Creates an element with a CSS class and some text. Text goes in with textContent (never innerHTML), so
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

  // Shows one of the three sections (list, form or detail) and hides the other two, then puts keyboard focus
  // on the page heading so screen reader users know the view changed.
  function ShowView(view) {
    listView.hidden = view !== listView;
    formView.hidden = view !== formView;
    detailView.hidden = view !== detailView;
    document.getElementById('new-request').hidden = !(view === listView && signedInUser && signedInUser.abilities.createRequests);
    pageTitle.focus();
  }

  // Shows a message at the top of the page for things that go wrong while loading.
  function ShowPageError(message) {
    Surge.ShowText(pageError, message);
  }

  // Turns a YYYY-MM-DD date into the reader's own format (for example 5 Dec 2026).
  function FormatDate(text) {
    return new Date(text + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // Turns an ISO time from the server into the reader's own date and time, in their own time zone.
  function FormatTimestamp(iso) {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  // Builds the coloured label that shows a request's status. The status is always written out in words,
  // so the meaning never depends on colour alone.
  function CreateStatusBadge(status, label) {
    return CreateElement('span', 'badge badge-' + status.toLowerCase().replace('_', '-'), label);
  }

  // Removes every red message from a form and its fields, using the prefix to find each field's message
  // element (for example "jobTitle" finds "jobTitle-error"). Called before showing fresh errors.
  function ClearFormErrors(prefixes, summaryId) {
    prefixes.forEach((name) => {
      const message = document.getElementById(name + '-error');
      if (message) {
        Surge.HideText(message);
      }
    });
    Surge.HideText(document.getElementById(summaryId));
  }

  // Shows the server's per-field messages under the matching fields. "idFor" maps a field name from the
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

  // Loads the interview templates once and keeps them in memory, so opening the form again does not ask the
  // server every time. Returns false (and shows a message) if they could not be loaded, because a request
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

  // Rebuilds the template dropdown so it lists only the templates that fit the job role and seniority chosen
  // above it (a template with no job role, or no seniority, fits any). It keeps the current choice if that
  // template still fits, and if exactly one template fits it picks that one, so most requests need no extra
  // click. "preferredId" lets the edit form say which template was saved on the request.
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

  // Shows the phases of whichever template is chosen in the dropdown, so the Project Leader can see what
  // candidates will go through before submitting. Hides the list again if nothing is chosen.
  function ShowTemplatePreview() {
    const preview = document.getElementById('template-preview');
    const chosen = (interviewTemplates || []).find((template) => String(template.id) === document.getElementById('templateId').value);
    preview.hidden = !chosen;
    if (chosen) {
      RenderPhases(preview, chosen.phases);
    }
  }

  // Asks the server who is signed in, fills in the name and role in the top bar and remembers what they
  // may do. If nobody is signed in the person goes back to the sign-in page.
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

  // Loads the requests this person may see and shows them in the list, with a sentence at the top that
  // explains what they are looking at for their role.
  async function ShowList() {
    Surge.HideText(pageError);
    if (messageForList) {
      ShowPageError(messageForList);
      messageForList = null;
    }
    const lead = document.getElementById('page-lead');
    lead.textContent = signedInUser.abilities.createRequests
      ? 'Ask for new people for your team and follow each request until HR decides.'
      : signedInUser.abilities.reviewRequests
        ? 'Review requests from Project Leaders, polish the job descriptions and make a decision.'
        : 'Every hiring request and where it stands. You can look but not change anything.';
    ShowView(listView);

    const result = await Surge.GetJson('/api/requests');
    if (result.status === 403) {
      window.location.replace('/no-access');
      return;
    }
    if (result.status !== 200) {
      ShowPageError('Something went wrong loading the requests. Please refresh the page.');
      return;
    }
    RenderList(result.data.requests);
  }

  // Fills the table with one row per request. The role title is a real link to the detail view, so it
  // works with the keyboard too. When there are no requests I show a friendly message instead of an empty table.
  function RenderList(requests) {
    const table = document.getElementById('request-table');
    const empty = document.getElementById('empty-state');
    const rows = document.getElementById('request-rows');
    const showRequester = !signedInUser.abilities.createRequests;
    rows.replaceChildren();
    document.getElementById('requester-heading').hidden = !showRequester;

    table.hidden = requests.length === 0;
    empty.hidden = requests.length !== 0;
    empty.textContent = signedInUser.abilities.createRequests
      ? "You haven't made any requests yet. Choose New request to ask for your first hire."
      : 'There are no hiring requests yet.';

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

  // Loads one request and shows it in the detail view. If it does not exist (or is not theirs to see) the
  // server says 404, and I send the person back to the list with a message.
  async function ShowDetail(id) {
    Surge.HideText(pageError);
    const result = await Surge.GetJson('/api/requests/' + id);
    if (result.status === 404 || result.status === 403) {
      messageForList = "That request doesn't exist or isn't yours to see.";
      window.location.hash = '';
      return;
    }
    if (result.status !== 200) {
      ShowPageError('Something went wrong loading that request. Please try again.');
      return;
    }
    openRequest = result.data;
    RenderDetail(result.data);
    ShowView(detailView);
  }

  // Fills the facts list (job role, team, people, reason and so on) for the detail view.
  function RenderFacts(request) {
    const facts = document.getElementById('detail-facts');
    facts.replaceChildren();
    [
      ['Requested by', request.requesterName],
      ['Job role', request.jobRoleName],
      ['Team or project', request.team],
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

  // Writes one history entry in plain words, such as "Priya (HR / recruiter) changed the status from
  // Submitted to In review".
  function DescribeHistoryEntry(entry) {
    const who = entry.actorName + ' (' + entry.actorRoleLabel + ') ';
    if (entry.eventType === 'SUBMITTED') {
      return who + 'submitted the request';
    }
    if (entry.eventType === 'EDITED') {
      return who + 'edited the request';
    }
    if (entry.eventType === 'RESUBMITTED') {
      return who + 'edited the request and sent it back to HR';
    }
    if (entry.eventType === 'DESCRIPTION_EDITED') {
      return who + 'edited the job description';
    }
    return who + 'changed the status from ' + entry.fromStatusLabel + ' to ' + entry.toStatusLabel;
  }

  // Fills the history list, oldest first, with the time and any note that went with each step.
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

  // Fills the whole detail view and decides which action panels to show. The panels shown come from the
  // server's "allowedActions" for this person and this status; the server checks the same rules again
  // whenever someone actually uses one.
  function RenderDetail(data) {
    const request = data.request;
    const actions = data.allowedActions;
    document.getElementById('detail-title').textContent = request.reference + ': ' + request.jobTitle;
    const badge = document.getElementById('detail-status');
    badge.className = 'badge badge-' + request.status.toLowerCase().replace('_', '-');
    badge.textContent = request.statusLabel;
    RenderFacts(request);
    RenderPhases(document.getElementById('detail-phases'), data.phases);
    document.getElementById('detail-template-note').textContent =
      'Shortlisted candidates for this role go through these phases, in this order (' + request.templateName + ' template).';

    document.getElementById('detail-actions').hidden = !actions.canEdit;
    document.getElementById('edit-request').textContent = request.status === 'NEEDS_INFO' ? 'Edit and resubmit' : 'Edit request';

    const description = document.getElementById('detail-description');
    description.textContent = request.jobDescription;
    description.hidden = actions.canEditDescription;
    const note = document.getElementById('description-note');
    note.hidden = !request.descriptionWasEdited;
    note.textContent = 'HR has edited this job description. The original draft is kept below.';
    document.getElementById('original-draft').hidden = !request.descriptionWasEdited;
    document.getElementById('detail-original').textContent = request.originalDescription;

    descriptionForm.hidden = !actions.canEditDescription;
    document.getElementById('description-text').value = request.jobDescription;
    document.getElementById('description-comment').value = '';
    ClearFormErrors(['description-text', 'description-comment'], 'description-error');

    const select = document.getElementById('status-select');
    select.replaceChildren();
    actions.nextStatuses.forEach((next) => {
      const option = CreateElement('option', '', next.label);
      option.value = next.value;
      option.dataset.commentRequired = String(next.commentRequired);
      select.appendChild(option);
    });
    statusForm.hidden = actions.nextStatuses.length === 0;
    document.getElementById('status-comment').value = '';
    UpdateStatusNoteLabel();
    ClearFormErrors(['status', 'status-comment'], 'status-form-error');

    RenderHistory(data.history);
  }

  // Changes the label of the decision note to say whether a note is required for the chosen status, so HR
  // knows before they press the button (the server insists on it either way).
  function UpdateStatusNoteLabel() {
    const select = document.getElementById('status-select');
    const chosen = select.options[select.selectedIndex];
    const required = chosen && chosen.dataset.commentRequired === 'true';
    document.getElementById('status-comment-label').textContent = required ? 'Note (required for this decision)' : 'Note (optional)';
  }

  // Opens the request form. With no request it is a blank "new request" form. With a request it is the edit
  // form, filled in with the current values and with the optional note to HR shown.
  async function ShowForm(request) {
    Surge.HideText(pageError);
    if (!(await LoadInterviewTemplates()) || !(await LoadJobRoles())) {
      return;
    }
    editingId = request ? request.id : null;
    const isResubmit = request && request.status === 'NEEDS_INFO';
    document.getElementById('form-title').textContent = request ? 'Edit ' + request.reference : 'New hiring request';
    document.getElementById('form-intro').textContent = request
      ? (isResubmit ? 'HR asked for more information. Update the request and send it back.' : 'You can change this request until HR makes a decision.')
      : 'Tell HR who you need and why. You can edit the request until HR makes a decision.';
    document.getElementById('form-submit').textContent = isResubmit ? 'Resubmit request' : (request ? 'Save changes' : 'Submit request');
    document.getElementById('comment-field').hidden = !request;
    document.getElementById('form-back').href = request ? '#' + request.id : '#';
    ClearFormErrors(RequestFormFields, 'form-error');

    RequestFormFields.forEach((name) => {
      const input = document.getElementById(name);
      input.value = request && request[name] !== undefined ? request[name] : '';
    });
    ShowMatchingTemplates(request ? String(request.templateId) : '');
    if (!request) {
      document.getElementById('targetStartDate').min = new Date().toISOString().slice(0, 10);
    }
    ShowView(formView);
  }

  // Sends the request form. A new request is created with POST; an edit uses PATCH. On success the person
  // lands on the request's detail page; on a validation problem the server's messages appear by each field.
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

  // Sends HR's edit of the job description. On success the detail page is reloaded so the new text, the
  // history entry and the "original draft" section all appear.
  async function SubmitDescriptionForm(event) {
    event.preventDefault();
    await Surge.RunWithButtonDisabled(event.submitter, SendDescriptionEdit);
  }

  // Does the actual work of sending HR's job description edit. It is separate from SubmitDescriptionForm so
  // the button can be switched off while this runs, which stops a double click sending the edit twice.
  async function SendDescriptionEdit() {
    ClearFormErrors(['description-text', 'description-comment'], 'description-error');
    const idFor = (name) => (name === 'jobDescription' ? 'description-text' : 'description-comment');
    const result = await Surge.SendJson('PATCH', '/api/requests/' + openRequest.request.id + '/job-description', {
      jobDescription: document.getElementById('description-text').value,
      comment: document.getElementById('description-comment').value,
    });
    if (result.status === 200) {
      await ShowDetail(openRequest.request.id);
    } else if (result.data && result.data.fields) {
      ShowFieldErrors(result.data.fields, idFor, 'description-error', result.data.error);
    } else {
      Surge.ShowText(document.getElementById('description-error'), (result.data && result.data.error) || 'Something went wrong. Please try again.');
    }
  }

  // Sends HR's decision (new status plus note). On success the detail page is reloaded to show the new
  // status and the history. If someone else got there first, the server's message explains.
  async function SubmitStatusForm(event) {
    event.preventDefault();
    await Surge.RunWithButtonDisabled(event.submitter, SendStatusChange);
  }

  // Does the actual work of sending HR's decision. It is separate from SubmitStatusForm so the button can be
  // switched off while this runs, which stops a double click sending the decision twice.
  async function SendStatusChange() {
    ClearFormErrors(['status', 'status-comment'], 'status-form-error');
    const idFor = (name) => (name === 'comment' ? 'status-comment' : 'status');
    const result = await Surge.PostJson('/api/requests/' + openRequest.request.id + '/status', {
      status: document.getElementById('status-select').value,
      comment: document.getElementById('status-comment').value,
    });
    if (result.status === 200) {
      await ShowDetail(openRequest.request.id);
    } else if (result.data && result.data.fields) {
      ShowFieldErrors(result.data.fields, idFor, 'status-form-error', result.data.error);
    } else {
      Surge.ShowText(document.getElementById('status-form-error'), (result.data && result.data.error) || 'Something went wrong. Please try again.');
    }
  }

  // Decides what to show from the part of the address after #: nothing means the list, "new" the blank form,
  // "edit-12" the edit form for request 12 and "12" the detail of request 12. It runs on load and every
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

  // Signs the person out and returns to the sign-in page, even if the request itself fails.
  async function SignOut() {
    try {
      await Surge.PostJson('/api/auth/logout', {});
    } finally {
      window.location.replace('/');
    }
  }

  document.getElementById('new-request').addEventListener('click', () => { window.location.hash = '#new'; });
  document.getElementById('edit-request').addEventListener('click', () => { window.location.hash = '#edit-' + openRequest.request.id; });
  document.getElementById('form-cancel').addEventListener('click', () => { window.location.hash = editingId ? '#' + editingId : ''; });
  document.getElementById('status-select').addEventListener('change', UpdateStatusNoteLabel);
  document.getElementById('templateId').addEventListener('change', ShowTemplatePreview);
  document.getElementById('jobRoleId').addEventListener('change', () => ShowMatchingTemplates());
  document.getElementById('seniority').addEventListener('change', () => ShowMatchingTemplates());
  document.getElementById('signout').addEventListener('click', SignOut);
  Surge.SetUpEnterToAdvance(requestForm);
  requestForm.addEventListener('submit', SubmitRequestForm);
  descriptionForm.addEventListener('submit', SubmitDescriptionForm);
  statusForm.addEventListener('submit', SubmitStatusForm);
  window.addEventListener('hashchange', ShowViewForAddress);

  LoadSignedInUser()
    .then((signedIn) => (signedIn ? ShowViewForAddress() : null))
    .catch(() => ShowPageError('Something went wrong loading this page. Please refresh.'));
})();
