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
  const holdChoice = document.getElementById('rejections-hold');
  const searchBox = document.getElementById('rejections-search');
  const vacancyFilter = document.getElementById('rejections-vacancy');
  const stateFilter = document.getElementById('rejections-state');
  const selectionLine = document.getElementById('rejections-selection');
  // The server refuses a bigger batch (MaximumBatchSize in RejectionService.js).
  const MaximumBatchSize = 100;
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

  // I return the tick boxes of the cards the filters are showing.
  function ListShownBoxes() {
    return [...list.querySelectorAll('.screening-row:not([hidden]) input')];
  }

  // I keep "Select all" and the count true, and switch the buttons off when nothing is ticked.
  function ShowSelection() {
    const shownBoxes = ListShownBoxes();
    const selectedCount = ListSelectedIds().length;
    selectAll.checked = selectedCount > 0 && selectedCount === Math.min(shownBoxes.length, MaximumBatchSize);
    confirmButton.disabled = overrideButton.disabled = selectedCount === 0 || selectedCount > MaximumBatchSize;
    selectionLine.textContent = shownBoxes.length
      ? selectedCount + ' selected, ' + shownBoxes.length + ' shown. One batch holds up to ' + MaximumBatchSize + '.'
      : 'No applications match.';
  }

  // I show the matching cards. A card that gets hidden is also unticked, because
  // nobody should be rejected while they are out of sight.
  function ApplyFilters() {
    const searchText = searchBox.value.trim().toLowerCase();
    list.querySelectorAll('.screening-row').forEach((card) => {
      card.hidden = !(card.dataset.searchText.includes(searchText)
        && (!vacancyFilter.value || card.dataset.vacancyId === vacancyFilter.value)
        && (!stateFilter.value || card.dataset.state === stateFilter.value));
      if (card.hidden) card.querySelector('input').checked = false;
    });
    DisarmConfirm();
    ShowSelection();
  }

  // I offer each vacancy that has something waiting, and keep the current choice if it is still there.
  function FillVacancyFilter(applications) {
    const chosenId = vacancyFilter.value;
    const titles = new Map(applications.map((application) => [String(application.vacancyId), application.jobTitle]));
    const allTitles = [...titles.values()];
    const options = [new Option('All vacancies', '')];
    titles.forEach((title, vacancyId) => {
      const isRepeated = allTitles.indexOf(title) !== allTitles.lastIndexOf(title);
      options.push(new Option(isRepeated ? title + ' (#' + vacancyId + ')' : title, vacancyId));
    });
    vacancyFilter.replaceChildren(...options);
    vacancyFilter.value = titles.has(chosenId) ? chosenId : '';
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
    row.dataset.vacancyId = String(application.vacancyId);
    row.dataset.state = application.isRejectionHeld ? 'held' : 'waiting';
    row.dataset.searchText = [application.label, application.jobTitle, application.rejectionReason].join(' ').toLowerCase();
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = String(application.applicationId);
    box.addEventListener('change', () => {
      DisarmConfirm();
      ShowSelection();
    });
    label.append(box, ' ' + application.label + ' · ' + application.jobTitle);
    row.appendChild(label);
    AddText(row, 'p', 'HR reason: ' + (application.rejectionReason || 'none given'));
    if (application.isRejectionHeld) AddText(row, 'p', 'Held until the vacancy closes. Confirm to reject now, or override to keep it in the process.', 'hint');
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
    DisarmConfirm();
    // With nothing to act on, I show only the sentence, never an empty tick box or buttons.
    controls.hidden = !(result.status === 200 && result.data && result.data.applications.length);
    if (result.status !== 200 || !result.data) {
      Surge.ShowRetryableError(status, 'I could not load the list.', LoadPending);
      return;
    }
    result.data.applications.forEach(AddApplication);
    FillVacancyFilter(result.data.applications);
    ApplyFilters();
    status.textContent = result.data.applications.length ? '' : 'Nothing is waiting for your decision.';
  }

  // I send one decision for everything ticked, then reload and say what happened.
  async function SendDecision(action, button) {
    await Surge.RunWithButtonDisabled(button, async () => {
      const result = await Surge.PostJson('/api/rejections/' + action, { applicationIds: ListSelectedIds(), note: note.value, isHold: holdChoice.checked });
      await LoadPending();
      if (result.status === 200) {
        note.value = '';
        const confirmedNotice = holdChoice.checked ? 'Rejection held.' : 'Rejection confirmed.';
        Surge.ShowSuccessNotice(action === 'confirm' ? confirmedNotice : 'Rejection overridden.');
        // The default is put back, so one held batch does not quietly hold the next.
        document.getElementById('rejections-now').checked = true;
      } else {
        status.textContent = (result.data && result.data.error) || 'I could not save that. Please try again.';
      }
    });
  }

  selectAll.addEventListener('change', () => {
    ListShownBoxes().forEach((box, position) => { box.checked = selectAll.checked && position < MaximumBatchSize; });
    DisarmConfirm();
    ShowSelection();
  });
  searchBox.addEventListener('input', ApplyFilters);
  vacancyFilter.addEventListener('change', ApplyFilters);
  stateFilter.addEventListener('change', ApplyFilters);
  document.getElementById('rejections-mode').addEventListener('change', DisarmConfirm);
  // A rejection sent at once cannot be undone, so the first click only asks.
  confirmButton.addEventListener('click', () => {
    if (!isConfirmArmed) {
      isConfirmArmed = true;
      confirmButton.textContent = (holdChoice.checked ? 'Click again to hold ' : 'Click again to reject ') + ListSelectedIds().length + ' selected';
      return;
    }
    SendDecision('confirm', confirmButton);
  });
  overrideButton.addEventListener('click', () => SendDecision('override', overrideButton));

  LoadPending().catch(() => { Surge.ShowRetryableError(status, 'I could not load the list.', LoadPending); });
})();
