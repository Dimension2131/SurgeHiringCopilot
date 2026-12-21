'use strict';

(function InitialiseOutcomesPage() {
  const list = document.getElementById('outcomes-list');
  const status = document.getElementById('outcomes-status');
  const OutcomesUrl = '/api/outcome-messages';
  const TemplatesUrl = '/api/outcome-templates';
  const ScreeningRejectionTemplateUrl = '/api/screening-rejection-template';
  const bulkControls = document.getElementById('outcomes-bulk');
  const selectAll = document.getElementById('outcomes-all');
  const bulkButton = document.getElementById('outcomes-send-selected');
  const resultLine = document.getElementById('outcomes-result');
  const BulkLabel = bulkButton.textContent;
  const templatesList = document.getElementById('templates-list');
  const templatesStatus = document.getElementById('templates-status');
  const templateForm = document.getElementById('template-form');
  const templateFormTitle = document.getElementById('template-form-title');
  const templateFields = {
    name: document.getElementById('template-name'),
    kind: document.getElementById('template-kind'),
    subject: document.getElementById('template-subject'),
    body: document.getElementById('template-body'),
  };
  const templateFieldErrors = {
    name: document.getElementById('template-name-error'),
    kind: document.getElementById('template-kind-error'),
    subject: document.getElementById('template-subject-error'),
    body: document.getElementById('template-body-error'),
  };
  const templateError = document.getElementById('template-error');
  const templateSaveButton = document.getElementById('template-save');
  const templateCancelButton = document.getElementById('template-cancel');
  const screeningRejectionForm = document.getElementById('screening-rejection-template-form');
  const screeningRejectionFields = {
    subject: document.getElementById('screening-rejection-subject'),
    body: document.getElementById('screening-rejection-body'),
  };
  const screeningRejectionFieldErrors = {
    subject: document.getElementById('screening-rejection-subject-error'),
    body: document.getElementById('screening-rejection-body-error'),
  };
  const screeningRejectionError = document.getElementById('screening-rejection-template-error');
  const screeningRejectionStatus = document.getElementById('screening-rejection-template-status');
  const screeningRejectionSaveButton = document.getElementById('screening-rejection-template-save');
  const screeningRejectionUpdated = document.getElementById('screening-rejection-template-updated');
  const drafts = new Map();
  let isBulkArmed = false;
  let isBulkSending = false;
  let templates = [];
  let editingTemplateId = null;

  function AddText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function AddField(parent, tagName, labelText, value, maxLength, idText) {
    const label = AddText(parent, 'label', labelText);
    const field = document.createElement(tagName);
    field.id = idText;
    label.htmlFor = idText;
    field.value = value;
    field.maxLength = maxLength;
    if (tagName === 'textarea') field.rows = 10;
    parent.appendChild(field);
    return field;
  }

  function AddFieldError(parent, field) {
    const error = AddText(parent, 'p', '', 'field-error');
    error.id = field.id + '-error';
    error.hidden = true;
    error.setAttribute('role', 'alert');
    field.setAttribute('aria-describedby', error.id);
    return error;
  }

  function SetFieldError(field, errorElement, message) {
    errorElement.textContent = message || '';
    errorElement.hidden = !message;
    if (message) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
  }

  function ListSelectedDrafts() {
    return [...drafts].filter(([box]) => box.checked).map(([, draft]) => draft);
  }

  function ShowSelection() {
    const selectedCount = ListSelectedDrafts().length;
    isBulkArmed = false;
    bulkButton.textContent = BulkLabel;
    bulkButton.disabled = selectedCount === 0;
    selectAll.checked = selectedCount > 0 && selectedCount === drafts.size;
    bulkControls.hidden = drafts.size === 0;
  }

  function ClearDraftProblems(draft) {
    draft.problem.textContent = '';
    SetFieldError(draft.subjectField, draft.subjectError, '');
    SetFieldError(draft.bodyField, draft.bodyError, '');
  }

  function ReportSendProblem(draft, result) {
    const data = result.data || {};
    const fields = data.fields || {};
    SetFieldError(draft.subjectField, draft.subjectError, fields.subject);
    SetFieldError(draft.bodyField, draft.bodyError, fields.body);
    const reason = data.error || (result.status === 0 ? 'I could not reach the server. Please try again.' : 'Please try again.');
    draft.problem.textContent = 'Not sent: ' + reason;
    draft.DisarmSend();
  }

  async function SendSelected() {
    const selected = ListSelectedDrafts();
    let sentCount = 0;
    isBulkSending = true;
    list.inert = true;
    bulkControls.inert = true;
    resultLine.textContent = '';
    try {
      for (const [index, draft] of selected.entries()) {
        resultLine.textContent = 'Sending ' + (index + 1) + ' of ' + selected.length + '…';
        ClearDraftProblems(draft);
        let result;
        try {
          result = await Surge.PostJson(OutcomesUrl + '/' + draft.message.id + '/send',
            { subject: draft.subjectField.value, body: draft.bodyField.value });
        } catch (error) {
          result = { status: 0, data: null };
        }
        if (result.status === 200) {
          sentCount += 1;
          drafts.delete(draft.box);
          draft.row.remove();
        } else {
          draft.box.checked = false;
          ReportSendProblem(draft, result);
        }
      }
    } finally {
      list.inert = false;
      bulkControls.inert = false;
      isBulkSending = false;
      ShowSelection();
    }
    const notSentCount = selected.length - sentCount;
    if (notSentCount === 0) await LoadList();
    resultLine.textContent = sentCount + ' sent, ' + notSentCount + ' not sent.' +
      (notSentCount > 0 ? ' The ones not sent are still listed with the reason. Reload the page to see any new messages.' : '');
  }

  async function SendMessage(draft, button) {
    resultLine.textContent = '';
    ClearDraftProblems(draft);
    await Surge.RunWithButtonDisabled(button, async () => {
      let result;
      try {
        result = await Surge.PostJson(OutcomesUrl + '/' + draft.message.id + '/send', { subject: draft.subjectField.value, body: draft.bodyField.value });
      } catch (error) {
        result = { status: 0, data: null };
      }
      if (result.status === 200) {
        await LoadList();
        Surge.ShowSuccessNotice('Sent. The candidate can now see the outcome.');
      } else if (result.status === 404 || result.status === 409) {
        await LoadList();
        status.textContent = (result.data && result.data.error) || 'I could not send that. Please try again.';
      } else {
        ReportSendProblem(draft, result);
      }
    });
  }

  async function RetryDraft(message, button) {
    resultLine.textContent = '';
    await Surge.RunWithButtonDisabled(button, async () => {
      let result;
      try {
        result = await Surge.PostJson(OutcomesUrl + '/' + message.id + '/retry', {});
      } catch (error) {
        result = { status: 0, data: null };
      }
      await LoadList();
      if (result.status === 200) {
        if (window.SurgeProgressUI) window.SurgeProgressUI.RefreshAll();
        Surge.ShowSuccessNotice('Asked for a new draft.');
      }
      else status.textContent = (result.data && result.data.error) || 'I could not do that. Please try again.';
    });
  }

  // A draft offers the templates made for its own outcome, plus the general ones.
  function FillTemplateOptions(select, outcome) {
    const chosen = select.value;
    const usable = templates.filter((template) => !template.kind || template.kind === 'GENERAL' || template.kind === outcome);
    select.replaceChildren();
    const first = document.createElement('option');
    first.value = '';
    first.textContent = usable.length ? 'Choose a template…' : (templates.length ? 'No templates for this outcome' : 'No templates saved yet');
    select.appendChild(first);
    usable.forEach((template) => {
      const option = document.createElement('option');
      option.value = String(template.id);
      option.textContent = template.name;
      select.appendChild(option);
    });
    select.value = usable.some((template) => String(template.id) === chosen) ? chosen : '';
    select.disabled = usable.length === 0;
  }

  function RefreshTemplateMenus() {
    drafts.forEach((draft) => FillTemplateOptions(draft.templateSelect, draft.message.outcome));
  }

  function AddEditableDraft(row, message, limits) {
    const label = AddText(row, 'label', ' Include in bulk send', 'check');
    const box = document.createElement('input');
    box.type = 'checkbox';
    label.prepend(box);
    box.addEventListener('change', ShowSelection);

    const pickerRow = document.createElement('div');
    pickerRow.className = 'button-row';
    row.appendChild(pickerRow);
    const templateSelect = document.createElement('select');
    templateSelect.id = 'outcome-template-' + message.id;
    templateSelect.setAttribute('aria-label', 'Saved template for this draft');
    pickerRow.appendChild(templateSelect);
    const applyButton = AddText(pickerRow, 'button', 'Use template', 'ghost');
    applyButton.type = 'button';

    const subjectField = AddField(row, 'input', 'Subject', message.subject, limits.subjectMax, 'outcome-subject-' + message.id);
    const subjectError = AddFieldError(row, subjectField);
    const bodyField = AddField(row, 'textarea', 'Message', message.body, limits.bodyMax, 'outcome-body-' + message.id);
    const bodyError = AddFieldError(row, bodyField);
    const sendButton = AddText(row, 'button', 'Send to candidate');
    sendButton.type = 'button';
    const SendLabel = sendButton.textContent;
    const ApplyLabel = applyButton.textContent;
    const problem = AddText(row, 'p', '', 'hint');
    problem.setAttribute('role', 'status');

    let isArmed = false;
    let isTemplateArmed = false;
    function DisarmSend() {
      isArmed = false;
      sendButton.textContent = SendLabel;
    }
    function DisarmTemplate() {
      isTemplateArmed = false;
      applyButton.textContent = ApplyLabel;
    }
    const draft = { message, row, box, subjectField, bodyField, subjectError, bodyError, problem, templateSelect, DisarmSend };
    drafts.set(box, draft);
    FillTemplateOptions(templateSelect, message.outcome);

    subjectField.addEventListener('input', () => SetFieldError(subjectField, subjectError, ''));
    bodyField.addEventListener('input', () => SetFieldError(bodyField, bodyError, ''));
    row.addEventListener('input', ShowSelection);
    templateSelect.addEventListener('change', DisarmTemplate);

    applyButton.addEventListener('click', () => {
      const template = templates.find((item) => String(item.id) === templateSelect.value);
      if (!template) {
        problem.textContent = 'Choose a template first.';
        return;
      }
      if (!isTemplateArmed) {
        isTemplateArmed = true;
        applyButton.textContent = 'Click again to replace this draft (' + message.outcomeLabel + ')';
        return;
      }
      subjectField.value = template.subject;
      bodyField.value = template.body;
      ClearDraftProblems(draft);
      problem.textContent = 'Template "' + template.name + '" is in the draft. Edit it if you like, then send.';
      DisarmTemplate();
      DisarmSend();
      ShowSelection();
    });

    sendButton.addEventListener('click', () => {
      if (!isArmed) {
        isArmed = true;
        sendButton.textContent = 'Click again to confirm: send now';
        return;
      }
      SendMessage(draft, sendButton);
    });
  }

  function AddMessage(message, limits) {
    const row = document.createElement('section');
    row.className = 'screening-row';
    AddText(row, 'h2', message.label + ' · ' + message.jobTitle);
    AddText(row, 'p', message.outcomeLabel, 'hint');
    if (message.canSend) {
      AddEditableDraft(row, message, limits);
    } else if (message.canRetry) {
      AddText(row, 'p', 'The AI could not write this draft. ' + (message.errorMessage || ''), 'hint');
      const retryButton = AddText(row, 'button', 'Draft again');
      retryButton.type = 'button';
      retryButton.addEventListener('click', () => RetryDraft(message, retryButton));
    } else {
      AddText(row, 'p', 'The draft is being written. Refresh in a moment.', 'hint');
    }
    list.appendChild(row);
  }

  async function LoadList() {
    resultLine.textContent = '';
    let result;
    try {
      result = await Surge.GetJson(OutcomesUrl);
    } catch (error) {
      result = { status: 0, data: null };
    }
    list.replaceChildren();
    drafts.clear();
    ShowSelection();
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(status, 'I could not load the list.', LoadList);
      return;
    }
    result.data.messages.forEach((message) => AddMessage(message, result.data.limits));
    ShowSelection();
    status.textContent = result.data.messages.length ? 'Name marker: ' + result.data.namePlaceholder : 'No outcome message is waiting.';
  }


  function ClearScreeningRejectionProblems() {
    screeningRejectionError.hidden = true;
    screeningRejectionError.textContent = '';
    Object.keys(screeningRejectionFields).forEach((key) => SetFieldError(screeningRejectionFields[key], screeningRejectionFieldErrors[key], ''));
  }

  function ReportScreeningRejectionProblem(result) {
    const data = result.data || {};
    const fields = data.fields || {};
    Object.keys(screeningRejectionFields).forEach((key) => SetFieldError(screeningRejectionFields[key], screeningRejectionFieldErrors[key], fields[key]));
    screeningRejectionError.textContent = data.error || (result.status === 0 ? 'I could not reach the server. Please try again.' : 'I could not save the screening rejection message. Please try again.');
    screeningRejectionError.hidden = false;
  }

  async function LoadScreeningRejectionTemplate() {
    let result;
    try {
      result = await Surge.GetJson(ScreeningRejectionTemplateUrl);
    } catch (error) {
      result = { status: 0, data: null };
    }
    if (result.status !== 200 || !result.data || !result.data.template) {
      Surge.ShowRetryableError(screeningRejectionStatus, 'I could not load the screening rejection message.', LoadScreeningRejectionTemplate);
      return false;
    }
    screeningRejectionFields.subject.value = result.data.template.subject;
    screeningRejectionFields.body.value = result.data.template.body;
    if (result.data.limits) {
      screeningRejectionFields.subject.maxLength = result.data.limits.subjectMax;
      screeningRejectionFields.body.maxLength = result.data.limits.bodyMax;
    }
    const markers = [result.data.candidateNamePlaceholder, result.data.jobTitlePlaceholder].filter(Boolean);
    screeningRejectionUpdated.textContent = markers.length ? 'Use ' + markers.join(' and ') + ' where those values should appear.' : '';
    screeningRejectionStatus.textContent = result.data.template.isCustomised && result.data.template.updatedAt
      ? 'Last saved: ' + new Date(result.data.template.updatedAt).toLocaleString()
      : 'Using the default screening rejection message.';
    return true;
  }

  async function SaveScreeningRejectionTemplate() {
    ClearScreeningRejectionProblems();
    const payload = { subject: screeningRejectionFields.subject.value, body: screeningRejectionFields.body.value };
    await Surge.RunWithButtonDisabled(screeningRejectionSaveButton, async () => {
      let result;
      try {
        result = await Surge.SendJson('PUT', ScreeningRejectionTemplateUrl, payload);
      } catch (error) {
        result = { status: 0, data: null };
      }
      if (result.status === 200 && result.data && result.data.template) {
        screeningRejectionFields.subject.value = result.data.template.subject;
        screeningRejectionFields.body.value = result.data.template.body;
        screeningRejectionStatus.textContent = 'Saved. This message will be used for future screening rejections; previously sent messages are unchanged.';
        Surge.ShowSuccessNotice('Screening rejection message saved.');
      } else {
        ReportScreeningRejectionProblem(result);
      }
    });
  }

  function ClearTemplateProblems() {
    templateError.hidden = true;
    templateError.textContent = '';
    Object.keys(templateFields).forEach((key) => SetFieldError(templateFields[key], templateFieldErrors[key], ''));
  }

  function ReportTemplateProblem(result) {
    const data = result.data || {};
    const fields = data.fields || {};
    Object.keys(templateFields).forEach((key) => SetFieldError(templateFields[key], templateFieldErrors[key], fields[key]));
    templateError.textContent = data.error || (result.status === 0 ? 'I could not reach the server. Please try again.' : 'I could not do that. Please try again.');
    templateError.hidden = false;
  }

  function ResetTemplateForm() {
    editingTemplateId = null;
    templateForm.reset();
    templateFormTitle.textContent = 'New template';
    templateSaveButton.textContent = 'Save template';
    templateCancelButton.hidden = true;
    ClearTemplateProblems();
  }

  function StartEditingTemplate(template) {
    ClearTemplateProblems();
    editingTemplateId = template.id;
    templateFields.name.value = template.name;
    templateFields.kind.value = template.kind || 'GENERAL';
    templateFields.subject.value = template.subject;
    templateFields.body.value = template.body;
    templateFormTitle.textContent = 'Edit template';
    templateSaveButton.textContent = 'Save changes';
    templateCancelButton.hidden = false;
    templateFields.name.focus();
  }

  function RenderTemplates() {
    templatesList.replaceChildren();
    templates.forEach((template) => {
      const row = document.createElement('section');
      row.className = 'screening-row';
      AddText(row, 'h3', template.name);
      AddText(row, 'p', 'For: ' + (template.kindLabel || 'General (any outcome)'), 'hint');
      AddText(row, 'p', 'Subject: ' + template.subject, 'hint');
      AddText(row, 'p', template.body.length > 200 ? template.body.slice(0, 200) + '…' : template.body, 'hint');
      const buttons = document.createElement('div');
      buttons.className = 'button-row';
      row.appendChild(buttons);
      const editButton = AddText(buttons, 'button', 'Edit', 'ghost');
      editButton.type = 'button';
      editButton.addEventListener('click', () => StartEditingTemplate(template));
      const deleteButton = AddText(buttons, 'button', 'Delete', 'ghost danger');
      deleteButton.type = 'button';
      let isArmed = false;
      deleteButton.addEventListener('click', () => {
        if (!isArmed) {
          isArmed = true;
          deleteButton.textContent = 'Click again to delete';
          return;
        }
        DeleteTemplate(template, deleteButton);
      });
      templatesList.appendChild(row);
    });
    templatesStatus.textContent = templates.length ? '' : 'No templates saved yet.';
    RefreshTemplateMenus();
  }

  async function LoadTemplates() {
    let result;
    try {
      result = await Surge.GetJson(TemplatesUrl);
    } catch (error) {
      result = { status: 0, data: null };
    }
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(templatesStatus, 'I could not load the templates.', LoadTemplates);
      return false;
    }
    templates = result.data.templates;
    const limits = result.data.limits;
    if (limits) {
      templateFields.name.maxLength = limits.nameMax;
      templateFields.subject.maxLength = limits.subjectMax;
      templateFields.body.maxLength = limits.bodyMax;
    }
    document.getElementById('template-name-marker').textContent = result.data.namePlaceholder
      ? 'Put ' + result.data.namePlaceholder + ' where the candidate\'s name should go.' : '';
    templatesStatus.textContent = '';
    RenderTemplates();
    return true;
  }

  async function SaveTemplate() {
    ClearTemplateProblems();
    const isEdit = editingTemplateId !== null;
    const payload = { name: templateFields.name.value, kind: templateFields.kind.value, subject: templateFields.subject.value, body: templateFields.body.value };
    await Surge.RunWithButtonDisabled(templateSaveButton, async () => {
      let result;
      try {
        result = await Surge.SendJson(isEdit ? 'PUT' : 'POST', isEdit ? TemplatesUrl + '/' + editingTemplateId : TemplatesUrl, payload);
      } catch (error) {
        result = { status: 0, data: null };
      }
      if (result.status === 200 || result.status === 201) {
        ResetTemplateForm();
        await LoadTemplates();
        Surge.ShowSuccessNotice(isEdit ? 'Template changed.' : 'Template saved.');
      } else if (result.status === 404) {
        ResetTemplateForm();
        await LoadTemplates();
        templateError.textContent = (result.data && result.data.error) || 'That template was not found.';
        templateError.hidden = false;
      } else {
        ReportTemplateProblem(result);
      }
    });
  }

  async function DeleteTemplate(template, button) {
    ClearTemplateProblems();
    await Surge.RunWithButtonDisabled(button, async () => {
      let result;
      try {
        result = await Surge.SendJson('DELETE', TemplatesUrl + '/' + template.id, {});
      } catch (error) {
        result = { status: 0, data: null };
      }
      if (result.status === 200 || result.status === 404) {
        if (editingTemplateId === template.id) ResetTemplateForm();
        await LoadTemplates();
        if (result.status === 200) Surge.ShowSuccessNotice('Template deleted.');
      } else {
        ReportTemplateProblem(result);
      }
    });
  }

  screeningRejectionForm.addEventListener('submit', (event) => {
    event.preventDefault();
    SaveScreeningRejectionTemplate();
  });
  Object.keys(screeningRejectionFields).forEach((key) => {
    screeningRejectionFields[key].addEventListener('input', () => SetFieldError(screeningRejectionFields[key], screeningRejectionFieldErrors[key], ''));
  });

  templateForm.addEventListener('submit', (event) => {
    event.preventDefault();
    SaveTemplate();
  });
  templateCancelButton.addEventListener('click', ResetTemplateForm);
  Object.keys(templateFields).forEach((key) => {
    templateFields[key].addEventListener('input', () => SetFieldError(templateFields[key], templateFieldErrors[key], ''));
  });

  selectAll.addEventListener('change', () => {
    drafts.forEach((draft) => { draft.box.checked = selectAll.checked; });
    ShowSelection();
  });
  bulkButton.addEventListener('click', () => {
    if (isBulkSending) return;
    if (!isBulkArmed) {
      isBulkArmed = true;
      bulkButton.textContent = 'Click again to send ' + ListSelectedDrafts().length + ' now';
      return;
    }
    SendSelected();
  });

  Promise.all([LoadTemplates(), LoadScreeningRejectionTemplate()])
    .then(() => LoadList())
    .catch(() => { Surge.ShowRetryableError(status, 'I could not load the list.', LoadList); });
})();
