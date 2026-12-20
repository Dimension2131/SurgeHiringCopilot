'use strict';

// I show HR the outcome messages that are waiting: the AI draft for each decided application, with the subject and
// text editable. Sending is permanent, so the first click only asks. Everything from the server goes onto the page
// as text, and the candidate's name never appears here.
(function InitialiseOutcomesPage() {
  const list = document.getElementById('outcomes-list');
  const status = document.getElementById('outcomes-status');
  const OutcomesUrl = '/api/outcome-messages';
  const bulkControls = document.getElementById('outcomes-bulk');
  const selectAll = document.getElementById('outcomes-all');
  const bulkButton = document.getElementById('outcomes-send-selected');
  const resultLine = document.getElementById('outcomes-result');
  const BulkLabel = bulkButton.textContent;
  // I keep each editable draft's row and fields here, keyed by its tick box, so bulk send uses the edited text.
  const drafts = new Map();
  let isBulkArmed = false;
  let isBulkSending = false;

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

  // I send the ticked drafts one at a time through the normal send, so each gets the same checks. A sent row is
  // removed; a refused one stays, with the reason and HR's edits.
  async function SendSelected() {
    const selected = ListSelectedDrafts();
    let sentCount = 0;
    isBulkSending = true;
    // I lock the whole page part, so nothing can be edited or sent twice while the batch runs.
    list.inert = true;
    bulkControls.inert = true;
    for (const draft of selected) {
      resultLine.textContent = 'Sending ' + (sentCount + 1) + ' of ' + selected.length + '…';
      const result = await Surge.PostJson(OutcomesUrl + '/' + draft.message.id + '/send',
        { subject: draft.subjectField.value, body: draft.bodyField.value }).catch(() => ({ status: 0 }));
      if (result.status === 200) {
        sentCount += 1;
        drafts.delete(draft.box);
        draft.row.remove();
      } else {
        draft.box.checked = false;
        draft.problem.textContent = 'Not sent: ' + ((result.data && result.data.error) || 'please try again.');
      }
    }
    list.inert = false;
    bulkControls.inert = false;
    isBulkSending = false;
    resultLine.textContent = sentCount + ' sent, ' + (selected.length - sentCount) + ' not sent.';
    ShowSelection();
  }

  // I send the edited message, then reload the list and say what happened.
  async function SendMessage(message, subjectField, bodyField, button) {
    await Surge.RunWithButtonDisabled(button, async () => {
      const result = await Surge.PostJson(OutcomesUrl + '/' + message.id + '/send', { subject: subjectField.value, body: bodyField.value });
      await LoadList();
      if (result.status === 200) Surge.ShowSuccessNotice('Sent. The candidate can now see the outcome.');
      else status.textContent = (result.data && result.data.error) || 'I could not send that. Please try again.';
    });
  }

  // I ask for a new draft after a failure.
  async function RetryDraft(message, button) {
    await Surge.RunWithButtonDisabled(button, async () => {
      const result = await Surge.PostJson(OutcomesUrl + '/' + message.id + '/retry', {});
      await LoadList();
      if (result.status === 200) {
        if (window.SurgeProgressUI) window.SurgeProgressUI.RefreshAll();
        Surge.ShowSuccessNotice('Asked for a new draft.');
      }
      else status.textContent = (result.data && result.data.error) || 'I could not do that. Please try again.';
    });
  }

  // I draw a draft HR can edit and send. The first click on Send only asks for confirmation.
  function AddEditableDraft(row, message, limits) {
    const label = AddText(row, 'label', ' Include in bulk send', 'check');
    const box = document.createElement('input');
    box.type = 'checkbox';
    label.prepend(box);
    box.addEventListener('change', ShowSelection);
    const subjectField = AddField(row, 'input', 'Subject', message.subject, limits.subjectMax, 'outcome-subject-' + message.id);
    const bodyField = AddField(row, 'textarea', 'Message', message.body, limits.bodyMax, 'outcome-body-' + message.id);
    const sendButton = AddText(row, 'button', 'Send to candidate');
    sendButton.type = 'button';
    const problem = AddText(row, 'p', '', 'hint');
    drafts.set(box, { message, row, box, subjectField, bodyField, problem });
    row.addEventListener('input', ShowSelection);
    let isArmed = false;
    sendButton.addEventListener('click', () => {
      if (!isArmed) {
        isArmed = true;
        sendButton.textContent = 'Click again to confirm: send now';
        return;
      }
      SendMessage(message, subjectField, bodyField, sendButton);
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

  // I reload the list of messages waiting for HR.
  async function LoadList() {
    const result = await Surge.GetJson(OutcomesUrl);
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

  LoadList().catch(() => { Surge.ShowRetryableError(status, 'I could not load the list.', LoadList); });
})();
