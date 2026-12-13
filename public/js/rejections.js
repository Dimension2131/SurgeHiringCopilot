'use strict';

// I show the assigned hiring manager each pending rejection with HR's reason and the anonymised evidence.
// Everything from the server goes onto the page as text.
(function InitialiseRejectionsPage() {
  const list = document.getElementById('rejections-list');
  const status = document.getElementById('rejections-status');
  const selectAll = document.getElementById('rejections-all');
  const note = document.getElementById('rejections-note');
  const controls = document.getElementById('rejections-controls');
  const confirmButton = document.getElementById('rejections-confirm');
  const overrideButton = document.getElementById('rejections-override');
  const ConfirmLabel = confirmButton.textContent;
  let isConfirmArmed = false;
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I add an element with plain text to a parent.
  function AddText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  // I return the ids that are ticked.
  function ListSelectedIds() {
    return [...list.querySelectorAll('input:checked')].map((box) => Number(box.value));
  }

  // I make confirming take two clicks again after anything changes.
  function DisarmConfirm() {
    isConfirmArmed = false;
    confirmButton.textContent = ConfirmLabel;
  }

  // I draw one application with its tick box, reason and evidence.
  function AddApplication(application) {
    const row = document.createElement('section');
    row.className = 'screening-row';
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = String(application.applicationId);
    box.addEventListener('change', DisarmConfirm);
    label.append(box, ' ' + application.label + ' · ' + application.jobTitle);
    row.appendChild(label);
    AddText(row, 'p', 'HR reason: ' + application.rejectionReason);
    const details = document.createElement('details');
    AddText(details, 'summary', 'Evidence and profile');
    application.judgements.forEach((judgement) => AddText(details, 'p',
      judgement.skillName + ' — ' + judgement.judgement.replace('_', ' ').toLowerCase() + ': ' + (judgement.evidenceQuote || judgement.explanation)));
    Object.values(application.profile).flat().forEach((item) => AddText(details, 'p', Object.values(item).filter(Boolean).join(' · '), 'hint'));
    row.appendChild(details);
    list.appendChild(row);
  }

  // I reload the pending list.
  async function LoadPending() {
    const result = await Surge.GetJson('/api/rejections/pending');
    list.replaceChildren();
    selectAll.checked = false;
    DisarmConfirm();
    // With nothing to act on, I show only the sentence, never an empty tick box or buttons.
    controls.hidden = !(result.status === 200 && result.data && result.data.applications.length);
    if (result.status !== 200 || !result.data) {
      status.textContent = 'I could not load the list. Please refresh.';
      return;
    }
    result.data.applications.forEach(AddApplication);
    status.textContent = result.data.applications.length ? '' : 'Nothing is waiting for your decision.';
  }

  // I send one decision for everything ticked, then reload and say what happened.
  async function SendDecision(action, button) {
    await Surge.RunWithButtonDisabled(button, async () => {
      const result = await Surge.PostJson('/api/rejections/' + action, { applicationIds: ListSelectedIds(), note: note.value });
      await LoadPending();
      if (result.status === 200) {
        note.value = '';
        Surge.ShowSuccessNotice(action === 'confirm' ? 'Rejection confirmed.' : 'Rejection overridden.');
      } else {
        status.textContent = (result.data && result.data.error) || 'I could not save that. Please try again.';
      }
    });
  }

  selectAll.addEventListener('change', () => {
    list.querySelectorAll('input').forEach((box) => { box.checked = selectAll.checked; });
    DisarmConfirm();
  });
  // Confirming cannot be undone, so the first click only asks.
  confirmButton.addEventListener('click', () => {
    if (!isConfirmArmed) {
      isConfirmArmed = true;
      confirmButton.textContent = 'Click again to reject ' + ListSelectedIds().length + ' selected';
      return;
    }
    SendDecision('confirm', confirmButton);
  });
  overrideButton.addEventListener('click', () => SendDecision('override', overrideButton));

  LoadPending().catch(() => { status.textContent = 'I could not load the list. Please refresh.'; });
})();
