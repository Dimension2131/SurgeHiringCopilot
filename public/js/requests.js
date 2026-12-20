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
  let skillDraft = [];
  // I remember whether the server allows hand-editing the skill list (HR_SKILL_EDIT_ENABLED). The server enforces it too.
  let skillEditingOn = false;
  let rubricDraft = [];
  const PanelPollTimers = { skills: null, advert: null };
  let loadedVacancyRequestId = null;
  let hiringManagerChoices = [];
  // The advert length limits, matching the check in VacancyService.js.
  const AdvertMinimumCharacters = 100;
  const AdvertMaximumCharacters = 12000;
  // The rubric groups in the order HR sees them. The codes and names match src/config/InterviewCriteriaSets.js (a test
  // checks that they still do), because each saved row carries the code of the set it belongs to.
  const RubricSkillsGroupCode = 'SKILLS';
  const RubricGeneralGroupCode = 'GENERAL';
  const RubricInterviewScope = 'INTERVIEW';
  const RubricGroups = Object.freeze([
    { code: RubricSkillsGroupCode, name: 'Skills' },
    { code: RubricGeneralGroupCode, name: 'General criteria' },
    { code: 'DESIGN_OWNERSHIP', name: 'Design and ownership' },
    { code: 'LEADERSHIP', name: 'Leadership' },
    { code: 'DELIVERY_RISK', name: 'Delivery and risk' },
  ]);
  const RubricCategoryLabels = Object.freeze({ MUST_HAVE: 'Must-have', NICE_TO_HAVE: 'Nice-to-have' });
  const RubricWeights = Object.freeze([1, 2, 3, 4, 5]);
  const RubricWaitingText = 'Waiting for the AI draft…';
  const RubricFailedText = 'The AI draft did not work. The current text is kept.';
  const RubricUnnamedText = 'Unnamed criterion';
  // I remember which rubric groups and rows HR has open (rows by their saved id), so drawing the editor again after a
  // save or after adding criteria puts everything back as HR left it. Both start empty, so every group starts collapsed.
  const openRubricGroups = new Set();
  const openRubricRows = new Set();
  let advertDraftDirty = false;
  let advertPreviewOpen = false;
  let advertRevealFrame = null;
  let advertRevealTarget = '';
  let advertRevealLastTime = 0;
  let advertRevealCarry = 0;
  let advertRevealPending = false;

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

  // I show how long the advert is against the allowed range. I count the trimmed text, as the server does.
  function UpdateAdvertCounter() {
    const length = document.getElementById('advert-text').value.trim().length;
    const counter = document.getElementById('advert-counter');
    counter.textContent = length.toLocaleString('en-US') + ' characters (allowed ' +
      AdvertMinimumCharacters.toLocaleString('en-US') + ' to ' + AdvertMaximumCharacters.toLocaleString('en-US') + ')';
    counter.classList.toggle('is-out-of-range', length < AdvertMinimumCharacters || length > AdvertMaximumCharacters);
  }

  // I clear the messages under the advert and rubric buttons, so one requisition never shows another's result.
  function ClearVacancyMessages() {
    ['advert-save-status', 'rubric-status'].forEach((id) => { document.getElementById(id).textContent = ''; });
    ['advert-error', 'rubric-error'].forEach((id) => { document.getElementById(id).hidden = true; });
  }

  // I reveal generated advert text quickly without delaying the actual generation or blocking editing.
  function RevealAdvertText(target) {
    const field = document.getElementById('advert-text');
    const text = String(target || '');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      CancelAdvertReveal(); field.value = text; UpdateAdvertCounter(); return;
    }
    if (!text.startsWith(field.value)) field.value = '';
    advertRevealTarget = text;
    if (advertRevealFrame !== null) return;
    advertRevealLastTime = 0; advertRevealCarry = 0;
    function StepReveal(now) {
      if (!advertRevealLastTime) advertRevealLastTime = now;
      advertRevealCarry += Math.min(64, now - advertRevealLastTime) * 0.34;
      advertRevealLastTime = now;
      const count = Math.max(1, Math.floor(advertRevealCarry));
      advertRevealCarry -= count;
      const remaining = advertRevealTarget.length - field.value.length;
      if (remaining > 0) field.value += advertRevealTarget.slice(field.value.length, field.value.length + Math.min(count, remaining));
      UpdateAdvertCounter();
      if (field.value.length < advertRevealTarget.length) advertRevealFrame = requestAnimationFrame(StepReveal);
      else { advertRevealFrame = null; advertRevealLastTime = 0; advertRevealCarry = 0; UpdateAdvertPreview(); }
    }
    advertRevealFrame = requestAnimationFrame(StepReveal);
  }

  // I stop the reveal immediately if HR starts editing or changes requisitions.
  function CancelAdvertReveal() {
    if (advertRevealFrame !== null) cancelAnimationFrame(advertRevealFrame);
    advertRevealFrame = null; advertRevealTarget = ''; advertRevealLastTime = 0; advertRevealCarry = 0;
  }

  // I stop one panel's timer when its requisition is no longer visible or its job has finished.
  function StopPanelPoll(panelName) {
    if (PanelPollTimers[panelName]) clearTimeout(PanelPollTimers[panelName]);
    PanelPollTimers[panelName] = null;
  }

  // I poll one panel without re-rendering the whole detail page or disturbing another panel's timer.
  function SchedulePanelPoll(panelName, requestId, refresh) {
    StopPanelPoll(panelName);
    PanelPollTimers[panelName] = setTimeout(async () => {
      PanelPollTimers[panelName] = null;
      if (window.location.hash !== '#' + requestId) return;
      try { await refresh(requestId); } catch (error) {
        const status = document.getElementById(panelName === 'skills' ? 'skills-status' : 'advert-status');
        status.textContent = 'Connection interrupted. I will check the job again shortly.';
        SchedulePanelPoll(panelName, requestId, refresh);
      }
    }, 900);
  }

  // I run a panel action once, keep its button disabled while it is in flight and report a clear result.
  async function RunPanelAction(button, errorElement, statusElement, action, successMessage, failureMessage) {
    if (!button || button.disabled) return false;
    button.disabled = true;
    errorElement.hidden = true;
    statusElement.textContent = 'Working…';
    try {
      const result = await action();
      if (result.status === 200) {
        statusElement.textContent = '';
        Surge.ShowSuccessNotice(successMessage);
        return true;
      }
      Surge.ShowText(errorElement, (result.data && result.data.error) || failureMessage);
      statusElement.textContent = 'The change was not saved.';
      return false;
    } catch (error) {
      Surge.ShowText(errorElement, 'Could not reach the server. Please try again.');
      statusElement.textContent = 'The connection failed. Your current edits are still here.';
      return false;
    } finally {
      button.disabled = false;
    }
  }

  // I bring a panel on the detail page into view and give it keyboard focus, so that after a step such as "Proceed"
  // the person lands on the work that is now waiting instead of at the top of the page. Nothing happens if the
  // panel is hidden for this person or this status.
  // I ask the shared progress panel to reconcile immediately after a workflow action queues background work.
  function RefreshAiProgress() { if (window.SurgeProgressUI) window.SurgeProgressUI.RefreshAll(); }

  function ScrollToPanel(panelId) {
    const panel = document.getElementById(panelId);
    if (!panel || panel.hidden) return;
    panel.tabIndex = -1;
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'start' });
  }

  // I show one of the three sections (list, form or detail) and hide the other two, then put keyboard focus on
  // the page heading so screen reader users know the view changed.
  function ShowView(view) {
    if (view !== detailView) {
      StopPanelPoll('skills');
      StopPanelPoll('advert');
      CancelAdvertReveal();
    }
    listView.hidden = view !== listView;
    formView.hidden = view !== formView;
    detailView.hidden = view !== detailView;
    document.getElementById('new-request').hidden = !(view === listView && signedInUser && signedInUser.abilities.createRequests);
    if (view === listView) { Surge.SetCrumbDetail(''); Surge.PageState.SetTitle(''); }
    pageTitle.focus();
    if (view && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && typeof view.animate === 'function') {
      view.animate([{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 170, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    }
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
    if (kind === 'PROJECT_LEAD') {
      return 'Hiring manager';
    }
    return 'Same job role, one level above the hire';
  }

  // Fills a numbered list with the phases of an interview template (for example 1. HR chat, 2. Assignment
  // project), including who runs each one. The detail page's phases already say who runs them and by name
  // ("runBy", "people", "note"); the preview under the template choice only has the kind, so I fall back to it.
  // The panel sizes chosen on the form, by phase position.
  let formPanelSizes = {};

  // I put a panel size picker under each interviewer-run phase of the form's template preview.
  function AddPanelPickers(listElement, phases) {
    phases.forEach((phase, index) => {
      if (phase.interviewerKind !== 'SAME_JOB_ROLE_NEXT_LEVEL') return;
      const label = CreateElement('label', 'phase-runby', 'Suggested panel size ');
      const select = document.createElement('select');
      [1, 2, 3, 4].forEach((size) => select.add(new Option(String(size), String(size))));
      select.value = String(formPanelSizes[phase.position] || 1);
      select.addEventListener('change', () => { formPanelSizes[phase.position] = Number(select.value); });
      label.appendChild(select);
      listElement.children[index].appendChild(label);
    });
  }

  function RenderPhases(listElement, phases) {
    listElement.replaceChildren();
    phases.forEach((phase) => {
      const item = document.createElement('li');
      item.appendChild(CreateElement('span', 'phase-name', phase.name));
      item.appendChild(CreateElement('span', 'phase-description', ' - ' + phase.description));
      const runBy = phase.runBy || DescribeInterviewerKind(phase.interviewerKind);
      const people = phase.people && phase.people.length > 0 ? ': ' + phase.people.join(', ') : '';
      item.appendChild(CreateElement('span', 'phase-runby', 'Run by ' + runBy + people));
      if (phase.panelSize) item.appendChild(CreateElement('span', 'phase-runby', 'Suggested panel: ' + phase.panelSize));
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
    hiringManagerChoices = result.data.hiringManagers;
    return true;
  }

  // I list only the Project Leaders of the job role chosen above, keeping the current pick if it still fits.
  function ShowMatchingHiringManagers() {
    const select = document.getElementById('hiringManagerId');
    const jobRoleId = document.getElementById('jobRoleId').value;
    const previousValue = select.value;
    select.replaceChildren(CreateElement('option', '', 'Me (the default)'));
    select.firstChild.value = '';
    hiringManagerChoices.filter((manager) => String(manager.jobRoleId) === jobRoleId).forEach((manager) => {
      const option = CreateElement('option', '', manager.displayName);
      option.value = String(manager.id);
      select.appendChild(option);
    });
    select.value = previousValue;
    if (select.selectedIndex < 0) select.value = '';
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
      AddPanelPickers(preview, chosen.phases);
    }
  }

  // I ask the server who is signed in, fill in the name and role in the top bar and remember what they may do.
  // If nobody is signed in the person goes back to the sign-in page.
  async function LoadSignedInUser() {
    const result = await Surge.GetCurrentUser();
    if (result.status === 401) {
      Surge.GoToSignIn();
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
      Surge.ShowRetryableError(pageError, 'Something went wrong loading the job requisitions.', Surge.IsRetryableStatus(result.status) ? RetryShowList : null);
      return;
    }
    RenderList(result.data.requests);
  }

  // I run the list load again from the Retry button. A second failure draws its own message, so I never throw.
  async function RetryShowList() {
    try {
      await ShowList();
    } catch (error) {
      Surge.ShowRetryableError(pageError, "We couldn't reach the server.", RetryShowList);
    }
  }

  // The same for the detail view of one requisition.
  async function RetryShowDetail(id) {
    try {
      await ShowDetail(id);
    } catch (error) {
      Surge.ShowRetryableError(pageError, "We couldn't reach the server.", () => RetryShowDetail(id));
    }
  }

  // I run the first page load again from the Retry button: who is signed in, then the view the address names.
  async function RetryStartPage() {
    try {
      if (await LoadSignedInUser()) await ShowViewForAddress();
    } catch (error) {
      Surge.ShowRetryableError(pageError, "We couldn't reach the server.", RetryStartPage);
    }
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
    } else {
      empty.textContent = 'There are no job requisitions yet.';
    }

    // Every cell carries its column name. A wide screen ignores it; a phone turns each row into a card and shows it as the label.
    const Labelled = (cell, label) => { cell.dataset.label = label; return cell; };
    requests.forEach((request) => {
      const row = document.createElement('tr');
      row.appendChild(Labelled(CreateElement('td', '', request.reference), 'Reference'));
      const titleCell = Labelled(document.createElement('td'), 'Job title');
      const link = CreateElement('a', '', request.jobTitle);
      link.href = '#' + request.id;
      titleCell.appendChild(link);
      row.appendChild(titleCell);
      row.appendChild(Labelled(CreateElement('td', '', request.jobRoleName), 'Job role'));
      row.appendChild(Labelled(CreateElement('td', 'number', request.positions), 'People'));
      if (showRequester) {
        row.appendChild(Labelled(CreateElement('td', '', request.requesterName), 'Requested by'));
      }
      const statusCell = Labelled(document.createElement('td'), 'Status');
      statusCell.appendChild(CreateStatusBadge(request.status, request.statusLabel));
      row.appendChild(statusCell);
      row.appendChild(Labelled(CreateElement('td', '', FormatTimestamp(request.updatedAt)), 'Updated'));
      rows.appendChild(row);
    });
  }

  // Loads one requisition and shows it in the detail view. If it does not exist (or is not theirs to see) the
  // server says 404, and I send the person back to the list with a message. When HR opens a submitted one,
  // I first ask the server to move it to In review (the agreed "starts when HR opens it" rule) and load it again,
  // so HR sees the review buttons straight away and the Project Leader can no longer edit it underneath them.
  async function ShowDetail(id) {
    StopPanelPoll('skills');
    StopPanelPoll('advert');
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
      Surge.ShowRetryableError(pageError, 'Something went wrong loading that job requisition.', Surge.IsRetryableStatus(result.status) ? () => RetryShowDetail(id) : null);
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
  // and STATUS_CHANGED only appear on older requisitions; I keep them so old history still reads
  // well.
  const HistoryWording = {
    SUBMITTED: 'submitted the job requisition',
    HIRING_MANAGER_CHANGED: 'changed the hiring manager',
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

  // I build the editable skill rows with DOM methods, so every HR-entered name stays plain text.
  function RenderSkillEditor(isDisabled) {
    const editor = document.getElementById('skills-editor');
    editor.replaceChildren();
    // With manual editing off every row is read-only, whatever the caller asked for.
    const isLocked = Boolean(isDisabled) || !skillEditingOn;
    skillDraft.forEach((skill, index) => {
      const row = CreateElement('div', 'skill-row skill-reveal');
      row.style.setProperty('--reveal-index', String(index));
      const name = document.createElement('input');
      name.type = 'text'; name.maxLength = 100; name.required = true; name.value = skill.name; name.disabled = isLocked; name.setAttribute('aria-label', 'Skill name');
      name.addEventListener('input', () => { skillDraft[index].name = name.value; });
      const category = document.createElement('select'); category.setAttribute('aria-label', 'Skill category');
      [['MUST_HAVE', 'Must-have'], ['NICE_TO_HAVE', 'Nice-to-have']].forEach(([value, label]) => {
        const option = CreateElement('option', '', label); option.value = value; category.appendChild(option);
      });
      category.value = skill.category; category.disabled = isLocked;
      category.addEventListener('change', () => { skillDraft[index].category = category.value; });
      const weight = document.createElement('select'); weight.setAttribute('aria-label', 'Skill weight (1 to 5)');
      [1, 2, 3, 4, 5].forEach((value) => { const option = CreateElement('option', '', String(value)); option.value = String(value); weight.appendChild(option); });
      weight.value = String(skill.weight); weight.disabled = isLocked;
      weight.addEventListener('change', () => { skillDraft[index].weight = Number(weight.value); });
      const up = CreateElement('button', 'ghost compact', '↑'); up.type = 'button'; up.disabled = isLocked || index === 0;
      up.addEventListener('click', () => { [skillDraft[index - 1], skillDraft[index]] = [skillDraft[index], skillDraft[index - 1]]; RenderSkillEditor(); });
      const down = CreateElement('button', 'ghost compact', '↓'); down.type = 'button'; down.disabled = isLocked || index === skillDraft.length - 1;
      down.addEventListener('click', () => { [skillDraft[index + 1], skillDraft[index]] = [skillDraft[index], skillDraft[index + 1]]; RenderSkillEditor(); });
      const remove = CreateElement('button', 'ghost compact danger', 'Remove'); remove.type = 'button'; remove.disabled = isLocked;
      remove.addEventListener('click', () => { skillDraft.splice(index, 1); RenderSkillEditor(); });
      row.append(name, category, weight, up, down, remove);
      editor.appendChild(row);
    });
  }

  // I set the skill buttons. Add and Save exist only while manual editing is on; Regenerate stays available either way,
  // and only a running generation job disables it.
  function ApplySkillButtons(isBusy) {
    ['add-must-skill', 'add-nice-skill', 'save-skills'].forEach((id) => {
      const button = document.getElementById(id);
      button.hidden = !skillEditingOn;
      button.disabled = Boolean(isBusy) || !skillEditingOn;
    });
    document.getElementById('regenerate-skills').disabled = Boolean(isBusy);
  }

  // I show the note that explains why Add and Save are missing, only while HR is reviewing with editing off.
  function ShowSkillEditNote(isReview) {
    document.getElementById('skills-edit-note').hidden = !(isReview && !skillEditingOn);
  }

  // I say what HR can do with the list right now, for the status line.
  function DescribeSkillReview(isReview) {
    if (!isReview) return 'Requirements analysis is ready to retry.';
    return skillEditingOn
      ? 'Review the generated skills, choose a weight from 1 (lowest) to 5 (highest), then save.'
      : 'Review the generated skills. If they are not right, use Regenerate to ask for a new list.';
  }

  // I show the skill editor only during requirements review, and keep a failed generation visible for HR to retry.
  function RenderSkills(data) {
    const panel = document.getElementById('skills-panel');
    const status = document.getElementById('skills-status');
    const actions = document.getElementById('skills-actions');
    const retry = document.getElementById('retry-skills');
    const error = document.getElementById('skills-error');
    const job = data.aiJob;
    const canManage = Boolean(data.canManageSkills);
    skillEditingOn = canManage && Boolean(data.skillEditingEnabled);
    const isReview = canManage && data.request.status === 'REQUIREMENTS_REVIEW';
    const isAnalysis = canManage && data.request.status === 'REQUIREMENTS_ANALYSIS';
    panel.hidden = !isReview && !isAnalysis;
    if (panel.hidden) { StopPanelPoll('skills'); return; }
    error.hidden = true;
    retry.hidden = !(isAnalysis && (!job || job.status === 'FAILED'));
    actions.hidden = !isReview;
    const isBusy = Boolean(job && ['QUEUED', 'RUNNING'].includes(job.status));
    panel.setAttribute('aria-busy', String(isBusy));
    if (isBusy) status.textContent = job.status === 'QUEUED' ? 'Skill generation is queued.' : 'Gemini is analysing the job description. The complete skill list will appear when validation finishes.';
    else if (job && job.status === 'FAILED') status.textContent = 'Skill generation failed: ' + (job.errorMessage || 'Please retry generation.');
    else status.textContent = DescribeSkillReview(isReview);
    skillDraft = (data.skills || []).map((skill) => ({ name: skill.name, category: skill.category, weight: skill.weight }));
    RenderSkillEditor(isBusy);
    ApplySkillButtons(isBusy);
    ShowSkillEditNote(isReview);
    if (isBusy) SchedulePanelPoll('skills', data.request.id, RefreshSkillsPanel);
    else StopPanelPoll('skills');
  }

  // I refresh only the skills job state; I replace the editor once the job finishes, never during a user's edits.
  async function RefreshSkillsPanel(requestId) {
    let result;
    try { result = await Surge.GetJson('/api/requests/' + requestId); } catch (error) {
      document.getElementById('skills-status').textContent = 'Connection interrupted. I will check the skills job again shortly.';
      SchedulePanelPoll('skills', requestId, RefreshSkillsPanel);
      return;
    }
    if (result.status !== 200) {
      document.getElementById('skills-status').textContent = 'The skills job status could not be loaded. I will retry shortly.';
      SchedulePanelPoll('skills', requestId, RefreshSkillsPanel);
      return;
    }
    const data = result.data;
    const job = data.aiJob;
    const status = document.getElementById('skills-status');
    const isBusy = Boolean(job && ['QUEUED', 'RUNNING'].includes(job.status));
    if (isBusy) {
      status.textContent = job.status === 'QUEUED' ? 'Skill generation is queued.' : 'Gemini is analysing the job description. The complete skill list will appear when validation finishes.';
      document.getElementById('skills-panel').setAttribute('aria-busy', 'true');
      document.getElementById('retry-skills').hidden = true;
      document.getElementById('retry-skills').disabled = true;
      ApplySkillButtons(true);
      document.querySelectorAll('#skills-editor input, #skills-editor select, #skills-editor button').forEach((control) => { control.disabled = true; });
      SchedulePanelPoll('skills', requestId, RefreshSkillsPanel);
      return;
    }
    // When the job finishes, the server moves the requisition on (analysis to review). The status badge, the
    // allowed buttons, the history and above all the advert and rubric panel depend on that status, so I redraw the
    // whole detail page from the fresh answer instead of only the skills panel. Without this, the advert and rubric
    // panel stayed hidden until the page was reloaded.
    if (openRequest && openRequest.request.id === data.request.id && openRequest.request.status !== data.request.status) {
      openRequest = data;
      RenderDetail(data);
      return;
    }
    const isReview = data.canManageSkills && data.request.status === 'REQUIREMENTS_REVIEW';
    const isAnalysis = data.canManageSkills && data.request.status === 'REQUIREMENTS_ANALYSIS';
    skillEditingOn = Boolean(data.canManageSkills) && Boolean(data.skillEditingEnabled);
    document.getElementById('skills-panel').hidden = !isReview && !isAnalysis;
    document.getElementById('skills-panel').setAttribute('aria-busy', 'false');
    if (!isReview && !isAnalysis) { StopPanelPoll('skills'); return; }
    skillDraft = (data.skills || []).map((skill) => ({ name: skill.name, category: skill.category, weight: skill.weight }));
    RenderSkillEditor(false);
    document.getElementById('skills-actions').hidden = !isReview;
    document.getElementById('retry-skills').hidden = !(isAnalysis && (!job || job.status === 'FAILED'));
    document.getElementById('retry-skills').disabled = false;
    ApplySkillButtons(false);
    ShowSkillEditNote(isReview);
    status.textContent = job && job.status === 'FAILED'
      ? 'Skill generation failed: ' + (job.errorMessage || 'Please retry generation.')
      : (skillEditingOn ? 'Skill generation is complete. Review the list and save any changes.' : 'Skill generation is complete. Review the list; use Regenerate if you want a new one.');
    StopPanelPoll('skills');
  }

  // I save the full edited list in one request and keep the current editor in place after success.
  async function SaveSkills() {
    if (!skillEditingOn) return;
    const requestId = openRequest.request.id;
    const saved = await RunPanelAction(document.getElementById('save-skills'), document.getElementById('skills-error'), document.getElementById('skills-status'),
      () => Surge.SendJson('PUT', '/api/requests/' + requestId + '/skills', { skills: skillDraft }), 'Skills saved.', 'Could not save the skills.');
    if (saved) RenderSkillEditor(false);
  }

  // I ask Gemini for a replacement skill list and refresh only the skills panel while it is running.
  async function RegenerateSkills() {
    const requestId = openRequest.request.id;
    const queued = await RunPanelAction(document.getElementById('regenerate-skills'), document.getElementById('skills-error'), document.getElementById('skills-status'),
      () => Surge.PostJson('/api/requests/' + requestId + '/regenerate-skills', {}), 'Skill generation queued.', 'Could not regenerate the skills.');
    if (queued) { RefreshAiProgress(); await RefreshSkillsPanel(requestId); }
  }

  // I retry an initial generation that failed after its automatic provider retries.
  async function RetrySkills() {
    const requestId = openRequest.request.id;
    const queued = await RunPanelAction(document.getElementById('retry-skills'), document.getElementById('skills-error'), document.getElementById('skills-status'),
      () => Surge.PostJson('/api/requests/' + requestId + '/retry-skills', {}), 'Skill generation queued again.', 'Could not retry generation.');
    if (queued) { RefreshAiProgress(); await RefreshSkillsPanel(requestId); }
  }

  // I copy a saved rubric row into the editor's own list. "isDescriptionEdited" records that HR typed in its
  // descriptions, so neither a late AI draft nor a save puts other text over them. "criteriaSet" says which group
  // the row is drawn in; the server decides it, so the editor only reads it.
  function CopyRubricRow(item) {
    return {
      id: item.id, name: item.name, category: item.category, weight: item.weight, assessmentScope: item.assessmentScope || 'CV',
      criteriaSet: item.criteriaSet,
      scoreDescriptions: Array.isArray(item.scoreDescriptions) ? item.scoreDescriptions.slice() : [],
      descriptionOrigin: item.descriptionOrigin, draftStatus: item.draftStatus,
      isDescriptionEdited: false, keepStoredDescriptions: true,
    };
  }

  // I say whether a row is still waiting for its AI draft.
  function IsAwaitingDraft(criterion) { return ['QUEUED', 'RUNNING'].includes(criterion.draftStatus); }

  // I work out which group a row is drawn in. Every saved row carries its criteria set. For a row without one I fall
  // back the way the server does: interview criteria are general criteria and everything else is a skill.
  function FindRubricGroupCode(criterion) {
    if (RubricGroups.some((group) => group.code === criterion.criteriaSet)) return criterion.criteriaSet;
    return criterion.assessmentScope === RubricInterviewScope ? RubricGeneralGroupCode : RubricSkillsGroupCode;
  }

  // I write "1 criterion" or "3 criteria" with the right form for the number.
  function FormatCount(count, singular, plural) { return count + ' ' + (count === 1 ? singular : plural); }

  // I say whether one set stored on an interview phase covers a rubric row. The set must be the row's set, and when the
  // phase names only some criteria of the set, the row's name must be one of them (an empty list means the whole set).
  function DoesPhaseSetCoverCriterion(phaseSet, criterion) {
    if (phaseSet.code !== FindRubricGroupCode(criterion)) return false;
    const namedCriteria = phaseSet.criterionNames || [];
    return namedCriteria.length === 0 || namedCriteria.some((name) => name.toLowerCase() === String(criterion.name).trim().toLowerCase());
  }

  // I list the names of the phases of this requisition's template that score one row, in phase order. If the templates
  // did not load, or the template is no longer on offer, I list nothing, and the row simply shows no chips.
  function ListPhasesScoringCriterion(criterion) {
    const templateId = openRequest && openRequest.request.templateId;
    const template = (interviewTemplates || []).find((item) => String(item.id) === String(templateId));
    if (!template) return [];
    return template.phases
      .filter((phase) => (phase.criteriaSets || []).some((phaseSet) => DoesPhaseSetCoverCriterion(phaseSet, criterion)))
      .map((phase) => phase.name);
  }

  // I draw the chips for the phases that score one row. They follow the name as it is typed, because a phase that
  // names a criterion stops scoring it once the row is renamed.
  function ShowRubricChips(index) {
    const holder = document.getElementById('rubric-chips-' + index);
    if (!holder) return;
    const phaseNames = ListPhasesScoringCriterion(rubricDraft[index]);
    holder.replaceChildren();
    holder.hidden = phaseNames.length === 0;
    if (phaseNames.length === 0) return;
    holder.appendChild(CreateElement('span', 'rubric-chips-label', 'Scored in'));
    phaseNames.forEach((phaseName) => holder.appendChild(CreateElement('span', 'phase-chip', phaseName)));
  }

  // I write the one-line summary above the groups and show the "waiting" flag on every group that still has a row
  // waiting for its AI draft, so HR can see where to look without opening anything.
  function ShowRubricSummary() {
    const summary = document.getElementById('rubric-summary');
    if (!summary) return;
    const waitingGroupCodes = new Set(rubricDraft.filter(IsAwaitingDraft).map(FindRubricGroupCode));
    RubricGroups.forEach((group) => {
      const flag = document.getElementById('rubric-group-flag-' + group.code);
      if (flag) flag.hidden = !waitingGroupCodes.has(group.code);
    });
    if (rubricDraft.length === 0) { summary.textContent = ''; return; }
    const waitingCount = rubricDraft.filter(IsAwaitingDraft).length;
    const groupCount = new Set(rubricDraft.map(FindRubricGroupCode)).size;
    summary.textContent = FormatCount(rubricDraft.length, 'criterion', 'criteria') + ' in ' + FormatCount(groupCount, 'group', 'groups') + '.'
      + (waitingCount > 0 ? ' ' + waitingCount + ' waiting for the AI draft.' : '');
  }

  // I show the calm waiting line on the closed row, and the queued or failed line and the redraft button inside the
  // open row. A published rubric has no redraft controls, so only the closed row's line is set there.
  function ShowRubricDraftState(index) {
    const criterion = rubricDraft[index];
    const flag = document.getElementById('rubric-row-flag-' + index);
    if (flag) {
      flag.textContent = RubricWaitingText;
      flag.hidden = !IsAwaitingDraft(criterion);
    }
    const state = document.getElementById('rubric-draft-state-' + index);
    const button = document.getElementById('rubric-redraft-' + index);
    if (!state || !button) return;
    if (IsAwaitingDraft(criterion)) state.textContent = RubricWaitingText;
    else if (criterion.draftStatus === 'FAILED') state.textContent = RubricFailedText;
    else state.textContent = '';
    button.disabled = IsAwaitingDraft(criterion);
  }

  // I bring newly arrived drafts into the editor without redrawing it, so typing is never interrupted.
  function MergeRubricDrafts(savedRows) {
    rubricDraft.forEach((criterion, index) => {
      const saved = savedRows.find((row) => row.id === criterion.id);
      if (!saved) return;
      criterion.descriptionOrigin = saved.descriptionOrigin;
      criterion.draftStatus = saved.draftStatus;
      if (criterion.isDescriptionEdited && JSON.stringify(criterion.scoreDescriptions) === JSON.stringify(saved.scoreDescriptions)) {
        criterion.isDescriptionEdited = false;
        criterion.keepStoredDescriptions = true;
      }
      if (!criterion.isDescriptionEdited) {
        criterion.scoreDescriptions = saved.scoreDescriptions.slice();
        criterion.scoreDescriptions.forEach((text, scoreIndex) => {
          const input = document.getElementById('rubric-score-' + index + '-' + scoreIndex);
          if (input && input.value !== text) input.value = text;
        });
      }
      ShowRubricDraftState(index);
    });
    ShowRubricSummary();
  }

  // I ask for a new AI draft of one row, checking first when that would replace text HR may have written.
  async function RedraftRubricRow(index) {
    if (!openRequest) return;
    const requestId = openRequest.request.id;
    const criterion = rubricDraft[index];
    const needsConfirmation = criterion.isDescriptionEdited || ['HR_EDITED', 'KEPT'].includes(criterion.descriptionOrigin);
    if (needsConfirmation && !window.confirm('Replace the descriptions of "' + criterion.name + '" with a new AI draft? Your edits to them will be lost.')) return;
    const queued = await RunPanelAction(document.getElementById('rubric-redraft-' + index), document.getElementById('rubric-error'), document.getElementById('rubric-status'),
      () => Surge.PostJson('/api/vacancies/manage/' + requestId + '/rubric/' + criterion.id + '/redraft', { confirmOverwrite: needsConfirmation }),
      'AI draft requested.', 'Could not request a new draft.');
    if (queued && openRequest && openRequest.request.id === requestId) {
      criterion.isDescriptionEdited = false;
      criterion.keepStoredDescriptions = true;
      document.getElementById('rubric-status').textContent = '';
      await LoadVacancyEditor(openRequest.request);
    }
  }

  // I make a group or a row open or closed as HR left it, and remember every later change in the given set.
  // The key is the group's code or the row's saved id.
  function KeepOpenStateOf(details, openKeys, key) {
    details.open = openKeys.has(key);
    details.addEventListener('toggle', () => {
      if (details.open) openKeys.add(key);
      else openKeys.delete(key);
    });
  }

  // I draw the closed line of one row: its name, category, weight and origin, plus the waiting flag. Each part has its
  // own id, so typing in the open row can keep the closed line up to date.
  function CreateRubricRowSummary(criterion, index) {
    const summary = document.createElement('summary');
    const isInterviewCriterion = criterion.assessmentScope === RubricInterviewScope;
    const name = CreateElement('span', 'rubric-row-name', criterion.name || RubricUnnamedText);
    name.id = 'rubric-row-name-' + index;
    const category = CreateElement('span', 'rubric-row-meta', RubricCategoryLabels[criterion.category] || criterion.category);
    category.id = 'rubric-row-category-' + index;
    const weight = CreateElement('span', 'rubric-row-meta', 'Weight ' + criterion.weight);
    weight.id = 'rubric-row-weight-' + index;
    const origin = CreateElement('span', 'origin-tag ' + (isInterviewCriterion ? 'origin-standard' : 'origin-ai'), isInterviewCriterion ? 'Standard interview criterion' : 'Vacancy skill');
    const flag = CreateElement('span', 'rubric-flag', RubricWaitingText);
    flag.id = 'rubric-row-flag-' + index; flag.hidden = true;
    summary.append(name, category, weight, origin, flag);
    return summary;
  }

  // I draw the three editable fields of one row (name, category, weight). Each change goes into rubricDraft and
  // into the row's closed line.
  function CreateRubricFields(index, isDisabled) {
    const criterion = rubricDraft[index];
    const name = document.createElement('input');
    name.type = 'text'; name.maxLength = 100; name.required = true; name.value = criterion.name;
    name.id = 'rubric-name-' + index; name.disabled = Boolean(isDisabled);
    name.addEventListener('input', () => {
      rubricDraft[index].name = name.value;
      document.getElementById('rubric-row-name-' + index).textContent = name.value.trim() || RubricUnnamedText;
      ShowRubricChips(index);
    });
    const category = document.createElement('select');
    category.id = 'rubric-category-' + index; category.disabled = Boolean(isDisabled);
    Object.entries(RubricCategoryLabels).forEach(([value, label]) => {
      const option = CreateElement('option', '', label); option.value = value; category.appendChild(option);
    });
    category.value = criterion.category;
    category.addEventListener('change', () => {
      rubricDraft[index].category = category.value;
      document.getElementById('rubric-row-category-' + index).textContent = RubricCategoryLabels[category.value] || category.value;
    });
    const weight = document.createElement('select');
    weight.id = 'rubric-weight-' + index; weight.disabled = Boolean(isDisabled);
    RubricWeights.forEach((value) => { const option = CreateElement('option', '', String(value)); option.value = String(value); weight.appendChild(option); });
    weight.value = String(criterion.weight);
    weight.addEventListener('change', () => {
      rubricDraft[index].weight = Number(weight.value);
      document.getElementById('rubric-row-weight-' + index).textContent = 'Weight ' + weight.value;
    });
    const fields = CreateElement('div', 'rubric-fields');
    [[name, 'Name'], [category, 'Category'], [weight, 'Weight (1–5)']].forEach(([control, text]) => {
      const field = CreateElement('div', 'rubric-field');
      const label = CreateElement('label', '', text);
      label.htmlFor = control.id;
      field.append(label, control);
      fields.appendChild(field);
    });
    return fields;
  }

  // I draw the five score descriptions of one row. Typing in one marks the row as edited, so no AI pass overwrites it.
  function CreateRubricScoreGrid(index, isDisabled) {
    const scores = CreateElement('div', 'rubric-score-grid');
    rubricDraft[index].scoreDescriptions.forEach((description, scoreIndex) => {
      const card = CreateElement('div', 'rubric-score-card');
      const label = CreateElement('label', '', 'Score ' + (scoreIndex + 1) + ' description');
      const input = document.createElement('textarea');
      input.rows = 2; input.maxLength = 300; input.required = true; input.value = description; input.className = 'rubric-description';
      input.id = 'rubric-score-' + index + '-' + scoreIndex; label.htmlFor = input.id; input.disabled = Boolean(isDisabled);
      input.addEventListener('input', () => {
        rubricDraft[index].scoreDescriptions[scoreIndex] = input.value;
        rubricDraft[index].isDescriptionEdited = true;
        rubricDraft[index].keepStoredDescriptions = false;
      });
      card.append(label, input);
      scores.appendChild(card);
    });
    return scores;
  }

  // I draw the per-row "Redraft with AI" button and the line that says whether a draft is waiting or failed.
  function CreateRubricRedraftControls(index) {
    const controls = CreateElement('div', 'rubric-redraft');
    const redraft = CreateElement('button', 'ghost small', 'Redraft with AI');
    redraft.type = 'button'; redraft.id = 'rubric-redraft-' + index;
    redraft.addEventListener('click', () => RedraftRubricRow(index));
    const state = CreateElement('p', 'hint');
    state.id = 'rubric-draft-state-' + index; state.setAttribute('role', 'status');
    controls.append(redraft, state);
    return controls;
  }

  // I draw one row: a closed line that opens to the chips, the editable fields and the score descriptions.
  function CreateRubricRow(index, isDisabled) {
    const criterion = rubricDraft[index];
    const row = CreateElement('details', 'rubric-row');
    KeepOpenStateOf(row, openRubricRows, criterion.id);
    const body = CreateElement('div', 'rubric-row-body');
    const chips = CreateElement('div', 'rubric-chips');
    chips.id = 'rubric-chips-' + index;
    const sourceNote = CreateElement('span', 'origin-tag origin-template', 'Starter score guidance');
    body.append(chips, sourceNote, CreateRubricFields(index, isDisabled), CreateRubricScoreGrid(index, isDisabled));
    if (!isDisabled) body.appendChild(CreateRubricRedraftControls(index));
    row.append(CreateRubricRowSummary(criterion, index), body);
    return row;
  }

  // I draw one group: its closed line (name, how many criteria, the waiting flag) and its rows in rubric order.
  // "rowIndexes" are positions in rubricDraft, which stay the numbers in the element ids.
  function CreateRubricGroup(group, rowIndexes, isDisabled) {
    const details = CreateElement('details', 'rubric-group');
    details.id = 'rubric-group-' + group.code;
    KeepOpenStateOf(details, openRubricGroups, group.code);
    const summary = document.createElement('summary');
    const flag = CreateElement('span', 'rubric-flag', RubricWaitingText);
    flag.id = 'rubric-group-flag-' + group.code; flag.hidden = true;
    summary.append(CreateElement('span', 'rubric-group-name', group.name), CreateElement('span', 'rubric-row-meta', FormatCount(rowIndexes.length, 'criterion', 'criteria')), flag);
    const body = CreateElement('div', 'rubric-group-body');
    rowIndexes.forEach((index) => body.appendChild(CreateRubricRow(index, isDisabled)));
    details.append(summary, body);
    return details;
  }

  // I draw the rubric as collapsible groups of collapsible rows and keep every change in rubricDraft until HR saves it.
  // Rows keep their order inside a group. A group with no rows is not drawn.
  function RenderRubricEditor(isDisabled) {
    const editor = document.getElementById('rubric-editor');
    editor.replaceChildren();
    RubricGroups.forEach((group) => {
      const rowIndexes = rubricDraft.map((criterion, index) => index).filter((index) => FindRubricGroupCode(rubricDraft[index]) === group.code);
      if (rowIndexes.length > 0) editor.appendChild(CreateRubricGroup(group, rowIndexes, isDisabled));
    });
    // The chips and waiting lines look their elements up by id, so I fill them in only now that every row is in the page.
    rubricDraft.forEach((criterion, index) => {
      ShowRubricChips(index);
      ShowRubricDraftState(index);
    });
    ShowRubricSummary();
  }

  // I load only the vacancy panel data and keep existing advert and rubric edits during every background poll.
  async function LoadVacancyEditor(request) {
    const panel = document.getElementById('vacancy-panel');
    const error = document.getElementById('vacancy-error');
    const isHR = Boolean(signedInUser && signedInUser.abilities.reviewRequests);
    const isAvailable = request && ['REQUIREMENTS_REVIEW', 'VACANCY_OPEN'].includes(request.status);
    panel.hidden = !isHR || !isAvailable;
    if (panel.hidden) { StopPanelPoll('advert'); return; }
    const isNewRequest = loadedVacancyRequestId !== request.id;
    if (isNewRequest) {
      panel.setAttribute('aria-busy', 'true');
      document.getElementById('advert-status').textContent = 'Loading advert and vacancy rubric…';
      document.getElementById('advert-text').disabled = true;
      document.getElementById('save-advert').disabled = true;
      document.getElementById('save-rubric').disabled = true;
      // The chips on each rubric row come from the template's phases, so I make sure the templates are loaded first.
      await LoadInterviewTemplates();
    }
    const result = await Surge.GetJson('/api/vacancies/manage/' + request.id);
    if (!openRequest || openRequest.request.id !== request.id || window.location.hash !== '#' + request.id) return;
    if (result.status !== 200) {
      panel.setAttribute('aria-busy', 'false');
      Surge.ShowText(error, (result.data && result.data.error) || 'Could not load the advert and vacancy rubric.');
      document.getElementById('retry-vacancy-load').hidden = false;
      return;
    }
    document.getElementById('retry-vacancy-load').hidden = true;
    const advert = result.data.advert;
    const job = result.data.aiJob;
    const advertText = document.getElementById('advert-text');
    const isBusy = Boolean(job && ['QUEUED', 'RUNNING'].includes(job.status));
    if (isNewRequest) {
      loadedVacancyRequestId = request.id;
      advertDraftDirty = false;
      CancelAdvertReveal();
      advertText.value = advert ? advert.advertText : '';
      rubricDraft = (result.data.rubric || []).map(CopyRubricRow);
      // A different requisition starts with every group and row collapsed.
      openRubricGroups.clear();
      openRubricRows.clear();
      RenderRubricEditor(request.status !== 'REQUIREMENTS_REVIEW');
      document.getElementById('add-missing-criteria').hidden = !result.data.hasMissingCriteria;
      ClearVacancyMessages();
    } else if (isBusy && job && job.progressMode === 'STREAMING' && job.progressText && !advertDraftDirty) {
      // I show the provider's genuine streamed text in the editor without treating it as a saved HR edit.
      RevealAdvertText(job.progressText);
    } else if (advert && !advertDraftDirty && advertText.value !== advert.advertText) {
      // I replace stale or partial generated text as soon as the saved advert arrives, even if the first poll missed RUNNING.
      if (advertRevealPending) { RevealAdvertText(advert.advertText); advertRevealPending = false; }
      else advertText.value = advert.advertText;
    }
    if (!isNewRequest) MergeRubricDrafts(result.data.rubric || []);
    const isDrafting = request.status === 'REQUIREMENTS_REVIEW' && (result.data.rubric || []).some(IsAwaitingDraft);
    error.hidden = true;
    advertText.disabled = false;
    const status = document.getElementById('advert-status');
    const progress = document.getElementById('advert-progress');
    if (job && job.progressText && job.progressMode !== 'STREAMING') {
      progress.textContent = job.progressText;
      progress.hidden = false;
    } else {
      progress.textContent = '';
      progress.hidden = true;
    }
    const isPublished = Boolean(advert && advert.status === 'PUBLISHED');
    if (job && job.status === 'QUEUED') status.textContent = 'Advert generation is queued. Waiting for Gemini…';
    else if (job && job.status === 'RUNNING' && job.progressText && job.progressMode === 'STREAMING') status.textContent = 'Gemini is writing the advert in the editor. It is saved only when generation finishes.';
    else if (job && job.status === 'RUNNING' && job.progressText) status.textContent = 'The completed advert response has arrived and is being saved.';
    else if (job && job.status === 'RUNNING') status.textContent = 'Gemini is preparing the advert…';
    else if (job && job.status === 'FAILED') status.textContent = 'Advert generation failed: ' + (job.errorMessage || 'Please retry. Any partial text is shown below.');
    else if (isPublished) status.textContent = 'Published. HR can edit this advert and save changes to the public listing.';
    else if (job && job.status === 'COMPLETED' && advert && advert.advertText && advert.advertText.trim().length >= 100) status.textContent = 'Advert generated and saved. Review or edit it before publishing.';
    else if (job && job.status === 'COMPLETED') status.textContent = 'Generation reported completion, but no valid saved advert was found. Please generate it again.';
    else if (advert) status.textContent = 'Advert draft saved. Review it and publish when ready.';
    else status.textContent = 'No advert draft yet. Generate one with AI or write it here.';
    const draftButton = document.getElementById('draft-advert');
    draftButton.hidden = request.status !== 'REQUIREMENTS_REVIEW' || isPublished;
    draftButton.disabled = isBusy;
    draftButton.textContent = job && job.status === 'FAILED' ? 'Retry advert generation' : 'Generate advert with AI';
    document.getElementById('save-advert').disabled = isBusy;
    document.getElementById('save-rubric').disabled = request.status !== 'REQUIREMENTS_REVIEW';
    document.getElementById('publish-vacancy').hidden = request.status !== 'REQUIREMENTS_REVIEW' || isPublished;
    document.getElementById('save-rubric').hidden = request.status !== 'REQUIREMENTS_REVIEW';
    if (request.status !== 'REQUIREMENTS_REVIEW') document.getElementById('add-missing-criteria').hidden = true;
    panel.setAttribute('aria-busy', String(isBusy));
    UpdateAdvertCounter();
    UpdateAdvertPreview();
    if (isBusy || isDrafting) SchedulePanelPoll('advert', request.id, RefreshVacancyPanel);
    else StopPanelPoll('advert');
  }

  // I refresh the advert job state without replacing HR's text, rubric edits or scroll position.
  async function RefreshVacancyPanel(requestId) {
    const request = openRequest && openRequest.request;
    if (!request || request.id !== requestId) return;
    await LoadVacancyEditor(request);
  }

  // I keep the candidate preview in sync without interpreting advert text as HTML.
  function UpdateAdvertPreview() {
    document.getElementById('preview-advert').setAttribute('aria-expanded', String(advertPreviewOpen));
  }

  // I render headings, paragraphs and bullet lists as safe DOM elements in the candidate-facing preview.
  function RenderCandidatePreview() {
    const body = document.getElementById('candidate-preview-body');
    body.replaceChildren();
    let list = null;
    document.getElementById('advert-text').value.split(/\r?\n/).forEach((line) => {
      const clean = line.trim();
      if (!clean) { list = null; return; }
      if (/^(responsibilities|essential skills|nice-to-have skills|skills|experience|about the role)$/i.test(clean)) {
        list = null; const heading = document.createElement('h3'); heading.textContent = clean; body.appendChild(heading);
      } else if (/^[-•*]\s+/.test(clean)) {
        if (!list) { list = document.createElement('ul'); body.appendChild(list); }
        const item = document.createElement('li'); item.textContent = clean.replace(/^[-•*]\s+/, ''); list.appendChild(item);
      } else {
        list = null; const paragraph = document.createElement('p'); paragraph.textContent = clean; body.appendChild(paragraph);
      }
    });
    document.getElementById('candidate-preview-job-title').textContent = openRequest.request.jobTitle;
    document.getElementById('candidate-preview-location').textContent = [openRequest.request.location, openRequest.request.workArrangement].filter(Boolean).join(' · ');
  }

  // I toggle the advert preview without navigating away from the editor.
  function ToggleAdvertPreview() {
    const dialog = document.getElementById('candidate-advert-preview');
    RenderCandidatePreview();
    if (!dialog.open) dialog.showModal();
    advertPreviewOpen = true;
    UpdateAdvertPreview();
  }

  // I queue AI advert drafting for the current requisition and begin polling only its advert panel.
  async function DraftAdvert() {
    if (!openRequest) return;
    const request = openRequest.request;
    const button = document.getElementById('draft-advert');
    const queued = await RunPanelAction(button, document.getElementById('vacancy-error'), document.getElementById('advert-status'),
      () => Surge.PostJson('/api/vacancies/manage/' + request.id + '/draft', {}), 'Advert generation queued. Gemini text will appear below as it arrives.', 'Could not queue advert generation.');
    if (queued) {
      RefreshAiProgress();
      // I let the next generation replace an intentionally cleared or discarded draft.
      advertDraftDirty = false;
      document.getElementById('advert-text').value = '';
      UpdateAdvertCounter();
      advertRevealPending = true;
      CancelAdvertReveal();
      button.disabled = true;
      try { await LoadVacancyEditor(request); } catch (error) {
        button.disabled = false;
        Surge.ShowText(document.getElementById('vacancy-error'), 'The advert job was queued, but its status could not be loaded. Retry loading this panel.');
        document.getElementById('retry-vacancy-load').hidden = false;
      }
    }
  }

  // I save HR's advert text without replacing the field or moving the page after success.
  async function SaveAdvert() {
    if (!openRequest) return;
    const requestId = openRequest.request.id;
    const advertField = document.getElementById('advert-text');
    const advertText = advertField.value;
    const saveStatus = document.getElementById('advert-save-status');
    const saved = await RunPanelAction(document.getElementById('save-advert'), document.getElementById('advert-error'), saveStatus,
      () => Surge.SendJson('PUT', '/api/vacancies/manage/' + requestId + '/advert', { advertText }), 'Advert saved.', 'Could not save the advert.');
    if (saved) {
      advertDraftDirty = advertField.value !== advertText;
      saveStatus.textContent = advertDraftDirty ? 'Advert saved. Further edits made while saving are still unsaved.' : 'Advert saved.';
      UpdateAdvertPreview();
    }
  }

  // I save the complete rubric at once and leave the edited rows in place after success.
  async function SaveRubric() {
    if (!openRequest) return;
    const requestId = openRequest.request.id;
    const rubricStatus = document.getElementById('rubric-status');
    let hasMissingCriteria = false;
    const saved = await RunPanelAction(document.getElementById('save-rubric'), document.getElementById('rubric-error'), rubricStatus,
      async () => {
        const result = await Surge.SendJson('PUT', '/api/vacancies/manage/' + requestId + '/rubric', { rubric: rubricDraft });
        hasMissingCriteria = Boolean(result.data && result.data.hasMissingCriteria);
        return result;
      }, 'Vacancy rubric saved.', 'Could not save the vacancy rubric.');
    if (saved) {
      rubricStatus.textContent = 'Vacancy rubric saved.';
      document.getElementById('add-missing-criteria').hidden = !hasMissingCriteria;
      RenderRubricEditor(false);
      // The reload picks up each row's new origin and any draft that is still waiting.
      await LoadVacancyEditor(openRequest.request);
    }
  }

  // I add the criteria the template needs to the end of the editor, so HR's unsaved edits to other rows stay.
  async function AddMissingCriteria() {
    if (!openRequest) return;
    const requestId = openRequest.request.id;
    const button = document.getElementById('add-missing-criteria');
    let addedRows = [];
    const added = await RunPanelAction(button, document.getElementById('rubric-error'), document.getElementById('rubric-status'),
      async () => {
        const result = await Surge.PostJson('/api/vacancies/manage/' + requestId + '/add-missing-criteria', {});
        addedRows = (result.data && result.data.addedRows) || [];
        return result;
      }, 'Missing criteria added.', 'Could not add the missing criteria.');
    if (added && openRequest && openRequest.request.id === requestId) {
      RefreshAiProgress();
      rubricDraft = rubricDraft.concat(addedRows.map(CopyRubricRow));
      button.hidden = true;
      RenderRubricEditor(false);
      // The new rows are queued for drafting, so I reload to show their state and keep checking.
      await LoadVacancyEditor(openRequest.request);
    }
  }

  // I publish the saved advert and rubric, then update only the status and vacancy panel.
  async function PublishVacancy() {
    if (!openRequest) return;
    const request = openRequest.request;
    const published = await RunPanelAction(document.getElementById('publish-vacancy'), document.getElementById('vacancy-error'), document.getElementById('advert-status'),
      () => Surge.PostJson('/api/vacancies/manage/' + request.id + '/publish', {}), 'Vacancy published successfully.', 'Could not publish the vacancy.');
    if (published) {
      request.status = 'VACANCY_OPEN';
      const badge = document.getElementById('detail-status');
      badge.className = BadgeClass('VACANCY_OPEN');
      badge.textContent = 'Vacancy open';
      try { await LoadVacancyEditor(request); } catch (error) {
        Surge.ShowText(document.getElementById('vacancy-error'), 'The vacancy was published, but the advert panel could not be refreshed. Retry loading it.');
        document.getElementById('retry-vacancy-load').hidden = false;
      }
    }
  }

  // I fill the whole detail view and decide which action panels to show. The panels come from the server's
  // "allowedActions" for this person and this status; the server checks the same rules again whenever someone
  // actually uses one.
  function RenderDetail(data) {
    const request = data.request;
    const actions = data.allowedActions;
    document.getElementById('detail-title').textContent = request.reference + ': ' + request.jobTitle;
    Surge.SetCrumbDetail(request.reference + ': ' + request.jobTitle);
    Surge.PageState.SetTitle(request.jobTitle);
    const badge = document.getElementById('detail-status');
    badge.className = BadgeClass(request.status);
    badge.textContent = request.statusLabel;
    RenderFacts(request);
    RenderPhases(document.getElementById('detail-phases'), data.phases);
    document.getElementById('detail-template-note').textContent =
      'Shortlisted candidates for this role go through these phases, in this order (' + request.templateName + ' template).';

    document.getElementById('detail-actions').hidden = !actions.canEdit;
    document.getElementById('edit-request').textContent = request.status === 'NEEDS_INFO' ? 'Edit and resubmit' : 'Edit job requisition';

    // Only older requisitions can have an HR edit, so I show the note only for those. New ones show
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
    RenderSkills(data);
    LoadVacancyEditor(request).catch(() => {
      if (!openRequest || openRequest.request.id !== request.id) return;
      document.getElementById('vacancy-panel').hidden = false;
      document.getElementById('vacancy-panel').setAttribute('aria-busy', 'false');
      Surge.ShowText(document.getElementById('vacancy-error'), 'Could not reach the server. You can retry loading this panel.');
      document.getElementById('retry-vacancy-load').hidden = false;
    });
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
    document.getElementById('form-back').href = request ? '/requests#' + request.id : '/requests';
    Surge.SetCrumbDetail(request ? 'Edit ' + request.reference : 'New job requisition');
    Surge.PageState.SetTitle(request ? 'Edit ' + request.reference : 'New job requisition');
    ClearFormErrors(RequestFormFields, 'form-error');

    RequestFormFields.forEach((name) => {
      const input = document.getElementById(name);
      input.value = request && request[name] !== undefined ? request[name] : '';
    });
    formPanelSizes = Object.assign({}, request && request.panelSizes);
    ShowMatchingTemplates(request ? String(request.templateId) : '');
    ShowMatchingHiringManagers();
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
    // I send only the sizes of pickers on screen, so a phase from a previously chosen template is left behind.
    payload.panelSizes = {};
    const chosenTemplate = (interviewTemplates || []).find((template) => String(template.id) === payload.templateId);
    (chosenTemplate ? chosenTemplate.phases : []).forEach((phase) => {
      if (formPanelSizes[phase.position]) payload.panelSizes[phase.position] = formPanelSizes[phase.position];
    });

    const button = document.getElementById('form-submit');
    button.disabled = true;
    try {
      const result = editingId
        ? await Surge.SendJson('PATCH', '/api/requests/' + editingId, payload)
        : await Surge.SendJson('POST', '/api/requests', payload);
      if (result.status === 200 || result.status === 201) {
        Surge.ShowSuccessNotice(editingId ? 'Job requisition saved.' : 'Job requisition created.');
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
  const NoteActionNotices = { 'send-back': 'Sent back.', proceed: 'Moved on.', withdraw: 'Job requisition withdrawn.' };
  async function SendNoteAction(action, noteId, errorId) {
    ClearFormErrors([noteId], errorId);
    const result = await Surge.PostJson('/api/requests/' + openRequest.request.id + '/' + action, {
      comment: document.getElementById(noteId).value,
    });
    if (result.status === 200) {
      if (action === 'proceed') RefreshAiProgress();
      Surge.ShowSuccessNotice(NoteActionNotices[action] || 'Done.');
      await ShowDetail(openRequest.request.id);
      // Proceeding opens requirements analysis, whose skills panel sits far below the top of the page.
      if (action === 'proceed') ScrollToPanel('skills-panel');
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
  document.getElementById('add-must-skill').addEventListener('click', () => { if (!skillEditingOn) return; skillDraft.push({ name: '', category: 'MUST_HAVE', weight: 3 }); RenderSkillEditor(); });
  document.getElementById('add-nice-skill').addEventListener('click', () => { if (!skillEditingOn) return; skillDraft.push({ name: '', category: 'NICE_TO_HAVE', weight: 2 }); RenderSkillEditor(); });
  document.getElementById('save-skills').addEventListener('click', SaveSkills);
  document.getElementById('regenerate-skills').addEventListener('click', RegenerateSkills);
  document.getElementById('retry-skills').addEventListener('click', RetrySkills);
  document.getElementById('draft-advert').addEventListener('click', DraftAdvert);
  document.getElementById('save-advert').addEventListener('click', SaveAdvert);
  document.getElementById('save-rubric').addEventListener('click', SaveRubric);
  document.getElementById('add-missing-criteria').addEventListener('click', AddMissingCriteria);
  document.getElementById('preview-advert').addEventListener('click', ToggleAdvertPreview);
  document.getElementById('close-candidate-preview').addEventListener('click', () => { document.getElementById('candidate-advert-preview').close(); advertPreviewOpen = false; UpdateAdvertPreview(); });
  document.getElementById('candidate-advert-preview').addEventListener('close', () => { advertPreviewOpen = false; UpdateAdvertPreview(); });
  document.getElementById('retry-vacancy-load').addEventListener('click', () => {
    if (openRequest) LoadVacancyEditor(openRequest.request).catch(() => {
      Surge.ShowText(document.getElementById('vacancy-error'), 'Could not reach the server. Please try again.');
    });
  });
  document.getElementById('advert-text').addEventListener('input', () => { CancelAdvertReveal(); advertRevealPending = false; advertDraftDirty = true; document.getElementById('advert-save-status').textContent = ''; UpdateAdvertCounter(); if (document.getElementById('candidate-advert-preview').open) RenderCandidatePreview(); UpdateAdvertPreview(); });
  document.getElementById('publish-vacancy').addEventListener('click', PublishVacancy);
  document.getElementById('edit-request').addEventListener('click', () => { window.location.hash = '#edit-' + openRequest.request.id; });
  document.getElementById('form-cancel').addEventListener('click', () => { window.location.hash = editingId ? '#' + editingId : ''; });
  // On a phone the history starts folded, so the actions above it are not pushed a screen away. It stays open on a wide screen.
  if (window.matchMedia('(max-width: 40rem)').matches) document.getElementById('history-section').open = false;
  document.getElementById('withdraw-confirm').addEventListener('change', (event) => {
    document.getElementById('withdraw-submit').disabled = !event.target.checked;
  });
  document.getElementById('templateId').addEventListener('change', () => {
    formPanelSizes = {};
    ShowTemplatePreview();
  });
  document.getElementById('jobRoleId').addEventListener('change', () => { ShowMatchingTemplates(); ShowMatchingHiringManagers(); });
  document.getElementById('seniority').addEventListener('change', () => ShowMatchingTemplates());
  document.getElementById('signout').addEventListener('click', SignOut);
  Surge.SetUpEnterToAdvance(requestForm);
  requestForm.addEventListener('submit', SubmitRequestForm);
  reviewForm.addEventListener('submit', SubmitReviewForm);
  withdrawForm.addEventListener('submit', SubmitWithdrawForm);
  window.addEventListener('hashchange', ShowViewForAddress);
  // The back links and the section crumb are real links to /requests, so they also work without scripts. With scripts I
  // keep the page: I only move the #part, which opens the list (or the detail the form came from) and adds a history entry.
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest ? event.target.closest('a.back-link') : null;
    if (!link) return;
    event.preventDefault();
    const target = new URL(link.href, window.location.href);
    if (target.hash === window.location.hash || (!target.hash && !window.location.hash)) { ShowViewForAddress().catch(() => {}); return; }
    window.location.hash = target.hash;
  });

  LoadSignedInUser()
    .then((signedIn) => (signedIn ? ShowViewForAddress() : null))
    .catch(() => Surge.ShowRetryableError(pageError, "We couldn't reach the server.", RetryStartPage));
})();
