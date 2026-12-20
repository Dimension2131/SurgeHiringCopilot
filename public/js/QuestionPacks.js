'use strict';

// I draw the question pack in two places. HR gets a panel under a shortlisted candidate's card to draft, edit, approve
// and delete the pack. An interviewer gets a read-only list of the approved packs for candidates they accepted.
// Everything from the server goes onto the page as text, never as HTML.
(function InitialiseQuestionPacks() {
  const PackStatuses = Object.freeze({ QUEUED: 'QUEUED', RUNNING: 'RUNNING', DRAFTED: 'DRAFTED', NO_GAPS: 'NO_GAPS', FAILED: 'FAILED' });
  const PollIntervalMilliseconds = 3000;
  const ConfirmWindowMilliseconds = 5000;
  const PackPath = '/api/question-packs/applications/';
  // I use these only until the server has sent its own limits; they match QuestionPackLimits on the server.
  const DefaultLimits = Object.freeze({ maxQuestions: 8, topicMax: 80, questionMax: 400, goodAnswerMax: 600 });

  // I make a small element with plain text in it.
  function MakeText(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    return element;
  }

  // I make a button that runs its work on a click.
  function MakeButton(label, className, work) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', () => Surge.RunWithButtonDisabled(button, work));
    return button;
  }

  // I make a button that must be clicked twice: the first click changes its words, and it goes back after a few seconds.
  function MakeTwoClickButton(label, confirmLabel, className, work) {
    let isArmed = false;
    let timer = null;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', () => {
      if (!isArmed) {
        isArmed = true;
        button.textContent = confirmLabel;
        timer = setTimeout(() => { isArmed = false; button.textContent = label; }, ConfirmWindowMilliseconds);
        return;
      }
      clearTimeout(timer);
      isArmed = false;
      button.textContent = label;
      Surge.RunWithButtonDisabled(button, work);
    });
    return button;
  }

  // I draw one editable question: topic, question, what a good answer shows, and a Delete button.
  function BuildQuestionEditor(item, index, limits, fieldErrors, onChange, onDelete) {
    const box = document.createElement('div');
    box.className = 'question-pack-item';
    const fields = [
      { key: 'topic', label: 'Topic (optional)', isLong: false, max: limits.topicMax },
      { key: 'question', label: 'Question', isLong: true, max: limits.questionMax },
      { key: 'goodAnswer', label: 'A good answer would show', isLong: true, max: limits.goodAnswerMax },
    ];
    fields.forEach((field) => {
      const label = document.createElement('label');
      label.className = 'question-pack-field';
      label.appendChild(MakeText('span', '', field.label));
      const input = document.createElement(field.isLong ? 'textarea' : 'input');
      if (field.isLong) input.rows = 3; else input.type = 'text';
      input.maxLength = field.max;
      input.value = item[field.key] || '';
      input.addEventListener('input', () => { item[field.key] = input.value; onChange(); });
      label.appendChild(input);
      const errorText = fieldErrors[field.key + '-' + index];
      if (errorText) label.appendChild(MakeText('span', 'error', errorText));
      box.appendChild(label);
    });
    const deleteButton = MakeButton('Delete question', 'ghost small danger', async () => onDelete());
    box.appendChild(deleteButton);
    return box;
  }

  // I build the HR panel for one shortlisted application. I load the pack, draw it, and poll while the AI is working.
  function BuildHrPanel(application) {
    const panel = document.createElement('div');
    panel.className = 'panel-fields question-pack';
    const message = MakeText('p', 'hint', 'Loading…');
    message.setAttribute('role', 'status');
    const body = document.createElement('div');
    panel.append(message, body);
    let pack = null;
    let limits = DefaultLimits;
    let draftQuestions = [];
    let isDirty = false;
    let fieldErrors = {};
    let pollTimer = null;

    // I show one line under the panel's title, as an error or as plain information.
    function ShowMessage(text, isError) {
      message.textContent = text;
      message.className = isError ? 'error' : 'hint';
    }

    // I take in a pack the server sent and draw it again.
    function TakePack(data) {
      pack = data.pack;
      limits = data.limits || limits;
      draftQuestions = (pack.questions || []).map((item) => Object.assign({}, item));
      isDirty = false;
      fieldErrors = {};
      DrawPack();
    }

    // I ask the server for the current pack.
    async function LoadPack() {
      const result = await Surge.GetJson(PackPath + application.applicationId);
      if (result.status !== 200 || !result.data) {
        ShowMessage('', true);
        Surge.ShowRetryableError(message, (result.data && result.data.error) || 'I could not load the question pack.', Surge.IsRetryableStatus(result.status) ? RetryLoadPack : null);
        return;
      }
      TakePack(result.data);
    }

    // I run the load again from the Retry button. A second failure draws its own message, so I never throw.
    async function RetryLoadPack() {
      try {
        await LoadPack();
      } catch (error) {
        ShowMessage('', true);
        Surge.ShowRetryableError(message, 'I could not reach the server.', RetryLoadPack);
      }
    }

    // I send one action and draw the answer, or show why it was refused.
    async function SendAction(action, payload, successText) {
      const result = await Surge.PostJson(PackPath + application.applicationId + '/' + action, payload || {});
      if (result.status !== 200 || !result.data) {
        fieldErrors = (result.data && result.data.fields) || {};
        DrawPack();
        ShowMessage((result.data && result.data.error) || 'That did not work. Please try again.', true);
        return false;
      }
      TakePack(result.data);
      if (window.SurgeProgressUI) window.SurgeProgressUI.RefreshAll();
      if (successText) Surge.ShowSuccessNotice(successText);
      return true;
    }

    // I draw the state: nothing yet, drafting, no gaps, failed, or a list of questions to review.
    function DrawPack() {
      clearTimeout(pollTimer);
      body.replaceChildren();
      const status = pack && pack.status;
      const hasQuestions = status === PackStatuses.DRAFTED;
      if (!status) ShowMessage('No question pack yet. It is aimed at the skills the CV did not fully show.', false);
      else if (pack.isDrafting) ShowMessage('Drafting the questions…', false);
      else if (pack.message) ShowMessage(pack.message, status === PackStatuses.FAILED);
      else ShowMessage(pack.isApproved ? 'Approved. Interviewers with an accepted interview for this candidate can read it.' : 'Waiting for your approval. Interviewers cannot see it yet.', false);

      if (pack && pack.isDrafting) {
        pollTimer = setTimeout(() => { if (panel.isConnected) LoadPack(); }, PollIntervalMilliseconds);
        return;
      }
      const actions = document.createElement('div');
      actions.className = 'question-pack-actions';
      if (hasQuestions) {
        body.appendChild(MakeText('span', pack.isApproved ? 'badge badge-approved' : 'badge badge-submitted', pack.isApproved ? 'Approved' : 'Not approved'));
        if (!draftQuestions.length) body.appendChild(MakeText('p', 'hint', 'There are no questions. Add one, or draft again.'));
        draftQuestions.forEach((item, index) => body.appendChild(BuildQuestionEditor(item, index, limits, fieldErrors, () => { isDirty = true; RefreshApproveButton(); }, async () => {
          draftQuestions.splice(index, 1);
          isDirty = true;
          fieldErrors = {};
          DrawPack();
        })));
        actions.appendChild(MakeButton('Add question', 'ghost small', async () => {
          if (draftQuestions.length >= limits.maxQuestions) { ShowMessage('A pack holds at most ' + limits.maxQuestions + ' questions. Delete one before adding another.', true); return; }
          draftQuestions.push({ topic: '', question: '', goodAnswer: '' });
          isDirty = true;
          fieldErrors = {};
          DrawPack();
        }));
        actions.appendChild(MakeButton('Save changes', 'primary small', async () => { await SendAction('save', { questions: draftQuestions }, 'Question pack saved. It needs approving again.'); }));
        actions.appendChild(MakeButton('Approve', 'primary small', async () => { await SendAction('approve', {}, 'Question pack approved.'); }));
      }
      const hasText = hasQuestions && pack.questions.length > 0;
      const draftLabel = !status ? 'Draft question pack' : status === PackStatuses.FAILED ? 'Try again' : 'Draft again';
      if (hasText) {
        actions.appendChild(MakeTwoClickButton(draftLabel, 'Click again to replace the questions', 'ghost small', async () => { await SendAction('draft', { replaceExisting: true }, 'Question pack drafted.'); }));
      } else {
        actions.appendChild(MakeButton(draftLabel, 'ghost small', async () => { await SendAction('draft', {}, null); }));
      }
      if (status) actions.appendChild(MakeTwoClickButton('Delete pack', 'Click again to delete', 'ghost small danger', async () => { await SendAction('delete', {}, 'Question pack deleted.'); }));
      body.appendChild(actions);
      RefreshApproveButton();
    }

    // Approve only makes sense for saved text, so I switch it off while there are unsaved edits.
    function RefreshApproveButton() {
      const approveButton = Array.from(body.querySelectorAll('button')).find((button) => button.textContent === 'Approve');
      if (!approveButton) return;
      const canApprove = Boolean(pack && pack.canApprove) && !isDirty;
      approveButton.disabled = !canApprove;
      approveButton.title = isDirty ? 'Save your changes first.' : '';
    }

    RetryLoadPack();
    return panel;
  }

  // I draw the approved packs an interviewer may read into one container. Nothing here can be edited.
  function DrawReadablePacks(container, packs) {
    container.replaceChildren();
    if (!packs.length) { container.appendChild(MakeText('p', 'hint', 'No question packs are ready for your interviews.')); return; }
    packs.forEach((pack) => {
      const details = document.createElement('details');
      details.className = 'question-pack-read';
      details.appendChild(MakeText('summary', '', pack.label + ' · ' + pack.jobTitle + ' · ' + pack.questions.length + ' question' + (pack.questions.length === 1 ? '' : 's')));
      const list = document.createElement('ol');
      pack.questions.forEach((item) => {
        const entry = document.createElement('li');
        if (item.topic) entry.appendChild(MakeText('span', 'badge badge-submitted', item.topic));
        entry.appendChild(MakeText('p', 'question-pack-question', item.question));
        entry.appendChild(MakeText('p', 'hint', 'A good answer would show: ' + item.goodAnswer));
        list.appendChild(entry);
      });
      details.appendChild(list);
      container.appendChild(details);
    });
  }

  // I load the interviewer's readable packs and draw them.
  async function LoadReadablePacks(container) {
    const result = await Surge.GetJson('/api/question-packs/mine');
    if (result.status !== 200 || !result.data) {
      const failure = MakeText('p', 'error', '');
      container.replaceChildren(failure);
      Surge.ShowRetryableError(failure, 'I could not load the question packs.', Surge.IsRetryableStatus(result.status) ? () => RetryLoadReadablePacks(container) : null);
      return;
    }
    DrawReadablePacks(container, result.data.packs);
  }

  // I run the load again from the Retry button. A second failure draws its own message, so I never throw.
  async function RetryLoadReadablePacks(container) {
    try {
      await LoadReadablePacks(container);
    } catch (error) {
      const failure = MakeText('p', 'error', '');
      container.replaceChildren(failure);
      Surge.ShowRetryableError(failure, 'I could not reach the server.', () => RetryLoadReadablePacks(container));
    }
  }

  Surge.QuestionPacks = { BuildHrPanel, LoadReadablePacks };
})();
