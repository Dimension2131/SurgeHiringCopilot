'use strict';

// I show HR the outcome messages that are waiting: the AI draft for each decided application, with the subject and
// text editable. Sending is permanent, so the first click only asks. Everything from the server goes onto the page
// as text, and the candidate's name never appears here. HR can also keep message templates and copy one into a draft;
// copying only fills the two fields, and sending still goes through the normal send.
(function InitialiseOutcomesPage() {
  const list = document.getElementById('outcomes-list');
  const status = document.getElementById('outcomes-status');
  const OutcomesUrl = '/api/outcome-messages';
  const TemplatesUrl = '/api/outcome-templates';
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
    subject: document.getElementById('template-subject'),
    body: document.getElementById('template-body'),
  };
  const templateFieldErrors = {
    name: document.getElementById('template-name-error'),
    subject: document.getElementById('template-subject-error'),
    body: document.getElementById('template-body-error'),
  };
  const templateError = document.getElementById('template-error');
  const templateSaveButton = document.getElementById('template-save');
  const templateCancelButton = document.getElementById('template-cancel');
  // I keep each editable draft's row and fields here, keyed by its tick box, so bulk send uses the edited text.
  const drafts = new Map();
  let isBulkArmed = false;
  let isBulkSending = false;
  // The saved templates, as the server last listed them, and the one being edited (null when making a new one).
  let templates = [];
  let editingTemplateId = null;

  // I add an element with plain text to a parent.
  function AddText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  // I add a labelled text field and return it.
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

  // I add the (hidden) message that sits under a field and say so on the field, so a problem is read next to it.
  function AddFieldError(parent, field) {
    const error = AddText(parent, 'p', '', 'field-error');
    error.id = field.id + '-error';
    error.hidden = true;
    error.setAttribute('role', 'alert');
    field.setAttribute('aria-describedby', error.id);
    return error;
  }

  // I show or clear the message under one field.
  function SetFieldError(field, errorElement, message) {
    errorElement.textContent = message || '';
    errorElement.hidden = !message;
    if (message) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
  }

  // I list the ticked drafts.
  function ListSelectedDrafts() {
    return [...drafts].filter(([box]) => box.checked).map(([, draft]) => draft);
  }

  // I keep the bulk controls true, and any change makes sending take two clicks again.
  function ShowSelection() {
    const selectedCount = ListSelectedDrafts().length;
    isBulkArmed = false;
    bulkButton.textContent = BulkLabel;
    bulkButton.disabled = selectedCount === 0;
    selectAll.checked = selectedCount > 0 && selectedCount === drafts.size;
    bulkControls.hidden = drafts.size === 0;
  }

  // I wipe everything a previous action left on one draft, so no old "Not sent" or field message outlives the next try.
  function ClearDraftProblems(draft) {
    draft.problem.textContent = '';
    SetFieldError(draft.subjectField, draft.subjectError, '');
    SetFieldError(draft.bodyField, draft.bodyError, '');
  }

  // I show why a send did not happen, beside the draft: the reason under the row, and any field message under its field.
  // The draft keeps whatever HR typed. The server's own words are used when there are some.
  function ReportSendProblem(draft, result) {
    const data = result.data || {};
    const fields = data.fields || {};
    SetFieldError(draft.subjectField, draft.subjectError, fields.subject);
    SetFieldError(draft.bodyField, draft.bodyError, fields.body);
    const reason = data.error || (result.status === 0 ? 'I could not reach the server. Please try again.' : 'Please try again.');
    draft.problem.textContent = 'Not sent: ' + reason;
    draft.DisarmSend();
  }

  // I send the ticked drafts one at a time through the normal send, so each gets the same checks. One that is refused,
  // or that fails to reach the server, never stops the others. A sent row is removed; a refused one stays, with the
  // reason and HR's edits.
  async function SendSelected() {
    const selected = ListSelectedDrafts();
    let sentCount = 0;
    isBulkSending = true;
    // I lock the whole page part, so nothing can be edited or sent twice while the batch runs.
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
    // When every message went, I reload so the page is true again (a hire can queue closing messages for other candidates).
    // When some did not, I keep their rows as they are, so HR's edits and the reasons stay in view.
    if (notSentCount === 0) await LoadList();
    resultLine.textContent = sentCount + ' sent, ' + notSentCount + ' not sent.' +
      (notSentCount > 0 ? ' The ones not sent are still listed with the reason. Reload the page to see any new messages.' : '');
  }

  // I send the edited message. A success reloads the list. A refusal that means the draft changed (already sent, or the
  // application moved on) reloads it too. Any other problem is shown beside the draft and HR's edits stay.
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

  // I ask for a new draft after a failure.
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

  // I fill a draft's template menu from the saved templates and keep the choice if that template still exists.
  function FillTemplateOptions(select) {
    const chosen = select.value;
    select.replaceChildren();
    const first = document.createElement('option');
    first.value = '';
    first.textContent = templates.length ? 'Choose a template…' : 'No templates saved yet';
    select.appendChild(first);
    templates.forEach((template) => {
      const option = document.createElement('option');
      option.value = String(template.id);
      option.textContent = template.name;
      select.appendChild(option);
    });
    select.value = templates.some((template) => String(template.id) === chosen) ? chosen : '';
    select.disabled = templates.length === 0;
  }

  // I refresh the template menu on every draft on the page, without touching what HR has typed.
  function RefreshTemplateMenus() {
    drafts.forEach((draft) => FillTemplateOptions(draft.templateSelect));
  }

  // I draw a draft HR can edit and send. The first click on Send only asks for confirmation. The template picker only
  // fills the two fields (after a confirming click, because it replaces the text), and a changed text needs a fresh confirm.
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
    FillTemplateOptions(templateSelect);

    // Typing in a field clears that field's message, so an old complaint never stays next to text HR has since fixed.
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
      // The text changed, so a send that was waiting for its second click must ask again, and so must a bulk send.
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

  // I draw one waiting message in the way its state allows.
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

  // I reload the list of messages waiting for HR. Anything an earlier action left on the page (the batch result line)
  // is cleared, because it described a list that no longer exists.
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

  // ---- Templates ----

  // I clear every message on the template form.
  function ClearTemplateProblems() {
    templateError.hidden = true;
    templateError.textContent = '';
    Object.keys(templateFields).forEach((key) => SetFieldError(templateFields[key], templateFieldErrors[key], ''));
  }

  // I show what the server said about a template save or delete: the form-level reason, and each field's own message.
  function ReportTemplateProblem(result) {
    const data = result.data || {};
    const fields = data.fields || {};
    Object.keys(templateFields).forEach((key) => SetFieldError(templateFields[key], templateFieldErrors[key], fields[key]));
    templateError.textContent = data.error || (result.status === 0 ? 'I could not reach the server. Please try again.' : 'I could not do that. Please try again.');
    templateError.hidden = false;
  }

  // I put the form back to "new template".
  function ResetTemplateForm() {
    editingTemplateId = null;
    templateForm.reset();
    templateFormTitle.textContent = 'New template';
    templateSaveButton.textContent = 'Save template';
    templateCancelButton.hidden = true;
    ClearTemplateProblems();
  }

  // I load a template into the form for editing.
  function StartEditingTemplate(template) {
    ClearTemplateProblems();
    editingTemplateId = template.id;
    templateFields.name.value = template.name;
    templateFields.subject.value = template.subject;
    templateFields.body.value = template.body;
    templateFormTitle.textContent = 'Edit template';
    templateSaveButton.textContent = 'Save changes';
    templateCancelButton.hidden = false;
    templateFields.name.focus();
  }

  // I draw the saved templates, each with Edit and a two-click Delete.
  function RenderTemplates() {
    templatesList.replaceChildren();
    templates.forEach((template) => {
      const row = document.createElement('section');
      row.className = 'screening-row';
      AddText(row, 'h3', template.name);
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

  // I reload the saved templates.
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

  // I save the form as a new template, or as changes to the one being edited.
  async function SaveTemplate() {
    ClearTemplateProblems();
    const isEdit = editingTemplateId !== null;
    const payload = { name: templateFields.name.value, subject: templateFields.subject.value, body: templateFields.body.value };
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
        // Someone deleted it while it was being edited, so the list on screen is out of date.
        ResetTemplateForm();
        await LoadTemplates();
        templateError.textContent = (result.data && result.data.error) || 'That template was not found.';
        templateError.hidden = false;
      } else {
        ReportTemplateProblem(result);
      }
    });
  }

  // I delete a template. Drafts already filled from it keep their text.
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
  // A sent message cannot be recalled, so the first click only asks.
  bulkButton.addEventListener('click', () => {
    if (isBulkSending) return;
    if (!isBulkArmed) {
      isBulkArmed = true;
      bulkButton.textContent = 'Click again to send ' + ListSelectedDrafts().length + ' now';
      return;
    }
    SendSelected();
  });

  // The templates load first, so each draft's menu is filled when the drafts are drawn.
  LoadTemplates().catch(() => { Surge.ShowRetryableError(templatesStatus, 'I could not load the templates.', LoadTemplates); })
    .then(() => LoadList())
    .catch(() => { Surge.ShowRetryableError(status, 'I could not load the list.', LoadList); });
})();
