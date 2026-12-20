'use strict';

// I show HR the ranked, anonymised applications for one open vacancy as cards. Everything from the server goes onto
// the page as text, never as HTML. The buttons HR needs (Shortlist, View contact, Recommend reject) sit on the card
// itself, and a filter bar above the list narrows it by status, ties or application number. Filtering only hides
// cards in the browser: the order always comes from the server, which ranks with RankApplications.
(function InitialiseScreeningPage() {
  const ProfileSectionTitles = [
    { key: 'qualifications', title: 'Qualifications' },
    { key: 'experience', title: 'Experience' },
    { key: 'skills', title: 'Skills' },
    { key: 'otherSkills', title: 'Other skills' },
  ];
  const JudgementLabels = { MET: 'Met', PARTIAL: 'Partly met', NOT_FOUND: 'No evidence' };
  const JudgementOrder = ['MET', 'PARTIAL', 'NOT_FOUND'];
  const CategoryLabels = { MUST_HAVE: 'Must-have', NICE_TO_HAVE: 'Nice-to-have' };
  const ApplicationStages = Object.freeze({
    RECEIVED: 'RECEIVED',
    SHORTLISTED: 'SHORTLISTED',
    REJECTION_RECOMMENDED: 'REJECTION_RECOMMENDED',
    NOT_SELECTED: 'NOT_SELECTED',
    HIRED: 'HIRED',
  });
  // I list the status chips in the filter bar. "stages: null" means every stage.
  const AllStagesFilterKey = 'ALL';
  const StageFilters = Object.freeze([
    { key: AllStagesFilterKey, label: 'All', stages: null },
    { key: 'TO_REVIEW', label: 'To review', stages: [ApplicationStages.RECEIVED] },
    { key: 'SHORTLISTED', label: 'Shortlisted', stages: [ApplicationStages.SHORTLISTED] },
    { key: 'REJECTION_PENDING', label: 'Rejection pending', stages: [ApplicationStages.REJECTION_RECOMMENDED] },
    { key: 'DECIDED', label: 'Decided', stages: [ApplicationStages.NOT_SELECTED, ApplicationStages.HIRED] },
  ]);
  const RejectionActions = Object.freeze({ RECOMMEND: 'recommend', WITHDRAW: 'withdraw' });
  const PanelNames = Object.freeze({ REVEAL: 'reveal', REJECT: 'reject', QUESTIONS: 'questions' });
  const PercentRoundingFactor = 10; // I round to one decimal place.
  const OtherReasonMaximumCharacters = 300; // The server enforces the same limit.
  const PercentMaximum = 100;

  const picker = document.getElementById('screening-vacancy');
  const searchBox = document.getElementById('screening-search');
  const filterBar = document.getElementById('screening-filters');
  const filterChipArea = document.getElementById('screening-filter-chips');
  const summaryLine = document.getElementById('screening-summary');
  const loading = document.getElementById('screening-loading');
  const errorBox = document.getElementById('screening-error');
  const notice = document.getElementById('screening-notice');
  const rankedSection = document.getElementById('screening-ranked');
  const manualSection = document.getElementById('screening-manual');
  const manualList = document.getElementById('screening-manual-list');
  const manualHeading = document.getElementById('screening-manual-title');
  const assessmentQueueButton = document.getElementById('screening-retry-failed');
  const assessmentQueueStatus = document.getElementById('screening-queue-status');
  const assessmentQueueAction = document.getElementById('screening-queue-action');
  const activityStrip = document.getElementById('screening-activity');
  const activityReason = document.getElementById('screening-activity-reason');
  const activityRoot = document.getElementById('ai-progress');
  let progressCounts = { active: 0, waitingRetry: 0, failed: 0 };
  let activityReasonKey = '';
  let vacancyHandlersBound = false;
  let popStateBound = false;
  let latestRequestNumber = 0;
  let revealReasons = [];
  let canSendTestEmail = false;
  let loadedApplications = [];
  let manualReviewCount = 0;
  let activeStageKey = AllStagesFilterKey;
  let showTiedOnly = false;
  let searchText = '';
  let listElement = null;
  let currentQueueStats = null;
  let queueRetryInProgress = false;
  const cardElements = new Map();
  const stageChipButtons = new Map();
  let tiedChipButton = null;
  let manualChipButton = null;
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I make a small element with plain text in it.
  function MakeTextElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    return element;
  }

  // I make a button with a label, a style class and a click handler.
  function MakeButton(label, className, onClick) {
    const button = MakeTextElement('button', className, label);
    button.type = 'button';
    if (onClick) button.addEventListener('click', onClick);
    return button;
  }

  // I turn a percentage into a short readable value, such as "87.5%".
  function FormatPercent(value) {
    return (Math.round(Number(value) * PercentRoundingFactor) / PercentRoundingFactor) + '%';
  }

  // I show or clear the one error message at the top of the page.
  function ShowError(message) {
    errorBox.textContent = message || '';
    errorBox.hidden = !message;
  }

  // I show a load failure with a Retry button that runs the same load again.
  function ShowLoadError(message, retry) {
    Surge.ShowRetryableError(errorBox, message, retry);
  }

  // I keep the AI activity strip folded under the queue, and open it myself when something needs attention: work that is
  // running or queued, work waiting to retry, or assessments that failed. I say why next to the title. If HR folds it
  // again, I leave it folded until the reason changes.
  function UpdateActivityStrip() {
    const queued = currentQueueStats ? (Number(currentQueueStats.queued) || 0) : 0;
    const running = currentQueueStats ? (Number(currentQueueStats.running) || 0) : 0;
    const failed = Math.max(currentQueueStats ? (Number(currentQueueStats.failed) || 0) : 0, progressCounts.failed);
    const working = Math.max(queued + running, progressCounts.active);
    const waiting = progressCounts.waitingRetry;
    const parts = [];
    if (working > 0) parts.push(working + (working === 1 ? ' assessment is running or queued' : ' assessments are running or queued'));
    if (waiting > 0) parts.push(waiting + (waiting === 1 ? ' is waiting to retry' : ' are waiting to retry'));
    if (failed > 0) parts.push(failed + (failed === 1 ? ' has failed' : ' have failed'));
    const key = working + '/' + waiting + '/' + failed;
    activityReason.textContent = parts.join(' · ');
    activityStrip.classList.toggle('needs-attention', parts.length > 0);
    if (key !== activityReasonKey) {
      activityReasonKey = key;
      if (parts.length > 0) activityStrip.open = true;
    }
  }

  // I show or hide the loading message and tell assistive technology the list is busy.
  function SetLoading(isLoading, message) {
    loading.textContent = message || '';
    loading.hidden = !isLoading;
    rankedSection.setAttribute('aria-busy', isLoading ? 'true' : 'false');
  }

  // I show a short message inside one card (a success or an error) and tell assistive technology about it.
  function ShowRowMessage(messageElement, message, isError) {
    messageElement.textContent = message || '';
    messageElement.className = (messageElement.dataset.baseClass ? messageElement.dataset.baseClass + ' ' : '') + (isError ? 'error' : 'hint');
    messageElement.setAttribute('role', isError ? 'alert' : 'status');
  }

  // I build one score (name, value and a bar) so HR can compare candidates at a glance. The bar is a native
  // progress element, so it needs no inline style and screen readers read the percentage.
  function BuildScoreItem(name, value, isMustHave) {
    const item = document.createElement('div');
    item.className = 'score-item';
    item.appendChild(MakeTextElement('span', 'score-name', name));
    item.appendChild(MakeTextElement('span', 'score-value', FormatPercent(value)));
    const meter = document.createElement('progress');
    meter.className = isMustHave ? 'score-meter is-must-have' : 'score-meter';
    meter.max = PercentMaximum;
    meter.value = Math.min(PercentMaximum, Math.max(0, Number(value)));
    meter.setAttribute('aria-label', name + ' ' + FormatPercent(value));
    item.appendChild(meter);
    return item;
  }

  // I count how many vacancy skills were met, partly met or not found, and show the counts as small chips.
  function BuildSkillSummary(judgements) {
    const summary = document.createElement('div');
    summary.className = 'skill-summary';
    JudgementOrder.forEach((judgementKey) => {
      const count = judgements.filter((judgement) => judgement.judgement === judgementKey).length;
      if (!count) return;
      const chipClass = 'badge screening-' + judgementKey.toLowerCase().replace('_', '-');
      summary.appendChild(MakeTextElement('span', chipClass, count + ' ' + JudgementLabels[judgementKey]));
    });
    return summary;
  }

  // I list one profile section (for example Experience) with the CV quotation behind each item.
  function BuildProfileSection(section, items) {
    const wrapper = document.createElement('div');
    wrapper.appendChild(MakeTextElement('h5', '', section.title));
    if (!items.length) {
      wrapper.appendChild(MakeTextElement('p', 'hint', 'Nothing listed.'));
      return wrapper;
    }
    const list = document.createElement('ul');
    list.className = 'screening-profile-list';
    items.forEach((item) => {
      const entry = document.createElement('li');
      const heading = Object.entries(item).filter(([key, value]) => key !== 'evidenceQuote' && value).map(([, value]) => value).join(' · ');
      entry.appendChild(MakeTextElement('span', '', heading));
      if (item.evidenceQuote) entry.appendChild(MakeTextElement('blockquote', 'screening-quote', item.evidenceQuote));
      list.appendChild(entry);
    });
    wrapper.appendChild(list);
    return wrapper;
  }

  // I show each vacancy skill with its judgement and the CV quotation, or the agreed no-evidence sentence.
  function BuildJudgementList(judgements) {
    const list = document.createElement('ul');
    list.className = 'skill-list';
    judgements.forEach((judgement) => {
      const entry = document.createElement('li');
      entry.className = 'skill-item';
      const head = document.createElement('div');
      head.className = 'skill-head';
      head.appendChild(MakeTextElement('strong', 'skill-name', judgement.skillName));
      head.appendChild(MakeTextElement('span', 'badge screening-' + judgement.judgement.toLowerCase().replace('_', '-'), JudgementLabels[judgement.judgement] || judgement.judgement));
      entry.appendChild(head);
      const categoryText = judgement.category ? CategoryLabels[judgement.category] + ', weight ' + judgement.weight : '';
      if (categoryText) entry.appendChild(MakeTextElement('p', 'skill-meta', categoryText));
      const evidence = judgement.judgement === 'NOT_FOUND' ? judgement.explanation : judgement.evidenceQuote;
      entry.appendChild(MakeTextElement(judgement.judgement === 'NOT_FOUND' ? 'p' : 'blockquote', judgement.judgement === 'NOT_FOUND' ? 'hint' : 'screening-quote', evidence));
      list.appendChild(entry);
    });
    return list;
  }

  // I build the box that shows a revealed name and email, with a button that clears it again.
  function BuildContactBox(contact, onHide) {
    const box = document.createElement('div');
    box.className = 'screening-contact';
    box.setAttribute('role', 'status');
    box.appendChild(MakeTextElement('p', '', 'Name: ' + contact.name));
    box.appendChild(MakeTextElement('p', '', 'Email: ' + (contact.email || 'No email on file')));
    if (contact.phoneFromCv) box.appendChild(MakeTextElement('p', '', 'Phone (found in CV, unverified): ' + contact.phoneFromCv));
    box.appendChild(MakeButton('Hide contact details', 'ghost small', onHide));
    return box;
  }

  // I build the test email button and show the Ethereal preview link it returns.
  function BuildTestEmailControl(application) {
    const wrapper = document.createElement('div');
    const message = document.createElement('p');
    const button = MakeButton('Send test email', 'ghost small', () => Surge.RunWithButtonDisabled(button, async () => {
      const result = await Surge.PostJson('/api/screening/applications/' + application.applicationId + '/test-email', {});
      if (result.status !== 200 || !result.data || !result.data.previewUrl) {
        ShowRowMessage(message, (result.data && result.data.error) || 'I could not send the test email.', true);
        return;
      }
      const link = MakeTextElement('a', '', 'Open the preview (nothing was delivered)');
      link.href = result.data.previewUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      message.replaceChildren(link);
    }));
    wrapper.append(button, message);
    return wrapper;
  }

  // I display aggregate queue health and enable retries only for failed assessments with retained CV text.
  async function LoadAssessmentQueueStatus() {
    const result = await Surge.GetJson('/api/screening/assessment-queue');
    if (result.status !== 200 || !result.data || !result.data.queue) {
      assessmentQueueStatus.textContent = (result.data && result.data.error) || 'Could not read the assessment queue status.';
      if (!queueRetryInProgress) {
        assessmentQueueButton.disabled = true;
        assessmentQueueButton.textContent = 'Retry failed assessments';
      }
      return false;
    }

    currentQueueStats = result.data.queue;
    const queued = Number(currentQueueStats.queued) || 0;
    const running = Number(currentQueueStats.running) || 0;
    const failed = Number(currentQueueStats.failed) || 0;
    const retryable = Number(currentQueueStats.retryableFailed) || 0;
    const blocked = Number(currentQueueStats.blockedFailed) || 0;
    assessmentQueueStatus.textContent = queued + ' queued · ' + running + ' running · ' + failed + ' failed';
    if (blocked > 0) {
      assessmentQueueStatus.textContent += ' · ' + blocked + ' failed ' + (blocked === 1 ? 'record is' : 'records are') + ' not retryable because the saved CV text is unavailable or expired';
    }
    if (!queueRetryInProgress) {
      assessmentQueueButton.textContent = retryable > 0
        ? 'Retry failed assessments (' + retryable + ')'
        : 'No failed assessments to retry';
      assessmentQueueButton.disabled = retryable === 0;
    }
    UpdateActivityStrip();
    return true;
  }

  // I confirm against fresh queue counts, then let the server atomically requeue eligible failures and wake the worker.
  async function RetryFailedAssessments() {
    if (queueRetryInProgress) return;
    let didRequeue = false;
    queueRetryInProgress = true;
    assessmentQueueButton.disabled = true;
    assessmentQueueButton.textContent = 'Checking failed assessments…';
    try {
      const refreshed = await LoadAssessmentQueueStatus();
      if (!refreshed) throw new Error('The current assessment queue status could not be loaded.');

      const retryable = currentQueueStats ? Number(currentQueueStats.retryableFailed) || 0 : 0;
      if (retryable < 1) {
        assessmentQueueAction.className = 'hint';
        assessmentQueueAction.textContent = 'There are no failed assessments with retained CV text available to retry.';
        return;
      }

      const confirmation = 'Retry ' + retryable + (retryable === 1 ? ' failed assessment?' : ' failed assessments?') +
        '\n\nThe application will reuse the saved CV text and run the assessments through the AI queue again.';
      if (!window.confirm(confirmation)) return;

      assessmentQueueButton.textContent = 'Re-queuing assessments…';
      const result = await Surge.PostJson('/api/screening/assessment-queue/retry-failed', {});
      if (result.status !== 200 || !result.data) {
        throw new Error((result.data && result.data.error) || 'The failed assessments could not be requeued. Please try again.');
      }
      const requeued = Number(result.data.requeued) || 0;
      didRequeue = requeued > 0;
      assessmentQueueAction.className = requeued > 0 ? 'hint' : 'error';
      assessmentQueueAction.textContent = requeued > 0
        ? 'Requeued ' + requeued + (requeued === 1 ? ' assessment. The AI queue will process it after any current retry delay.' : ' assessments. The AI queue will process them after any current retry delay.')
        : 'There were no eligible failed assessments left to retry.';
    } catch (error) {
      assessmentQueueAction.className = 'error';
      assessmentQueueAction.textContent = error && error.message
        ? error.message
        : 'The failed assessments could not be requeued. Please try again.';
    } finally {
      queueRetryInProgress = false;
      await LoadAssessmentQueueStatus().catch(() => {});
      if (didRequeue && picker.value) await LoadApplications(picker.value, true).catch(() => {});
    }
  }

  // I warn HR about vacancies whose hiring manager cannot act, and offer a replacement. The warning sits above the filter bar.
  async function ShowUnavailableManagers() {
    const result = await Surge.GetJson('/api/screening/unavailable-managers');
    if (result.status !== 200 || !result.data) return;
    result.data.vacancies.forEach((vacancy) => {
      const box = document.createElement('div');
      box.className = 'manager-alert';
      box.appendChild(MakeTextElement('p', 'error', vacancy.jobTitle + ': hiring manager ' + vacancy.managerName + ' is unavailable, so rejections cannot be approved.'));
      const controls = document.createElement('div');
      controls.className = 'manager-alert-controls';
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Replacement hiring manager for ' + vacancy.jobTitle);
      vacancy.replacements.forEach((person) => {
        const option = MakeTextElement('option', '', person.displayName);
        option.value = String(person.id);
        select.appendChild(option);
      });
      const button = MakeButton('Reassign', 'primary small', () => Surge.RunWithButtonDisabled(button, async () => {
        const saved = await Surge.PostJson('/api/screening/vacancies/' + vacancy.vacancyId + '/hiring-manager', { managerId: Number(select.value) });
        if (saved.status === 200) { box.remove(); Surge.ShowSuccessNotice('Hiring manager reassigned.'); }
        else box.appendChild(MakeTextElement('p', 'error', (saved.data && saved.data.error) || 'I could not reassign.'));
      }));
      controls.append(select, button);
      box.appendChild(controls);
      filterBar.before(box);
    });
  }

  // I build the reveal form for a shortlisted application: a reason list, a text box that only shows for "Other",
  // and a button. The server checks the reason again and writes the audit row before it sends anything back.
  function BuildRevealPanel(application) {
    const form = document.createElement('div');
    form.className = 'panel-fields screening-reveal';
    const selectId = 'reveal-reason-' + application.applicationId;
    const textId = 'reveal-text-' + application.applicationId;
    const reasonLabel = MakeTextElement('label', '', 'Reason for viewing contact details');
    reasonLabel.htmlFor = selectId;
    const reasonSelect = document.createElement('select');
    reasonSelect.id = selectId;
    revealReasons.forEach((reason) => {
      const option = document.createElement('option');
      option.value = reason.code;
      option.textContent = reason.label;
      reasonSelect.appendChild(option);
    });
    const textLabel = MakeTextElement('label', '', 'Explain the reason (5 to 300 characters)');
    textLabel.htmlFor = textId;
    const textInput = document.createElement('input');
    textInput.type = 'text';
    textInput.id = textId;
    textInput.maxLength = OtherReasonMaximumCharacters;
    const textWrapper = document.createElement('div');
    textWrapper.hidden = true;
    textWrapper.appendChild(textLabel);
    textWrapper.appendChild(textInput);
    const message = document.createElement('p');
    const resultSlot = document.createElement('div');
    const showButton = MakeButton('Show contact details', 'primary small', () => Surge.RunWithButtonDisabled(showButton, async () => {
      ShowRowMessage(message, '', false);
      const result = await Surge.PostJson('/api/screening/applications/' + application.applicationId + '/reveal-contact', {
        reasonCode: reasonSelect.value, otherReasonText: textInput.value,
      });
      if (result.status !== 200 || !result.data || !result.data.contact) {
        ShowRowMessage(message, (result.data && result.data.error) || 'I could not show the contact details. Please try again.', true);
        return;
      }
      const contactBox = BuildContactBox(result.data.contact, () => resultSlot.replaceChildren());
      if (canSendTestEmail && result.data.contact.email) contactBox.appendChild(BuildTestEmailControl(application));
      resultSlot.replaceChildren(contactBox);
    }));
    reasonSelect.addEventListener('change', () => {
      const chosen = revealReasons.find((reason) => reason.code === reasonSelect.value);
      textWrapper.hidden = !(chosen && chosen.needsText);
    });
    const buttonRow = document.createElement('div');
    buttonRow.className = 'panel-buttons';
    buttonRow.appendChild(showButton);
    [reasonLabel, reasonSelect, textWrapper, buttonRow, message, resultSlot].forEach((element) => form.appendChild(element));
    return form;
  }

  // I send a rejection recommendation or its withdrawal, then reload the list so the card shows its new stage.
  async function SendRejectionAction(application, action, reasonText) {
    const result = await Surge.PostJson('/api/rejections/' + action + '/' + application.applicationId, { reason: reasonText });
    if (result.status !== 200) return { ok: false, error: (result.data && result.data.error) || 'I could not save that. Please try again.' };
    Surge.ShowSuccessNotice(action === RejectionActions.RECOMMEND ? 'Rejection recommended.' : 'Recommendation withdrawn.');
    await LoadApplications(picker.value, true);
    return { ok: true };
  }

  // I build the reason box for "Recommend reject". The reason is optional and never shown to the candidate.
  function BuildRejectionPanel(application, closePanel) {
    const form = document.createElement('div');
    form.className = 'panel-fields';
    const reasonInput = document.createElement('input');
    reasonInput.type = 'text';
    reasonInput.maxLength = OtherReasonMaximumCharacters;
    reasonInput.id = 'rejection-reason-' + application.applicationId;
    const label = MakeTextElement('label', '', 'Reason (optional, up to 300 characters). Only HR and the Project Lead see it.');
    label.htmlFor = reasonInput.id;
    const message = document.createElement('p');
    const confirmButton = MakeButton('Confirm recommendation', 'primary small', () => Surge.RunWithButtonDisabled(confirmButton, async () => {
      ShowRowMessage(message, '', false);
      const outcome = await SendRejectionAction(application, RejectionActions.RECOMMEND, reasonInput.value);
      if (!outcome.ok) ShowRowMessage(message, outcome.error, true);
    }));
    const buttonRow = document.createElement('div');
    buttonRow.className = 'panel-buttons';
    buttonRow.append(confirmButton, MakeButton('Cancel', 'ghost small', closePanel));
    form.append(label, reasonInput, buttonRow, message);
    return form;
  }

  // I build the chips next to the application name: Tied, Shortlisted, Rejection recommended, Not selected or Hired.
  function BuildStageChips(application) {
    const chips = [];
    if (application.isTied) chips.push(MakeTextElement('span', 'badge screening-tied', 'Tied'));
    if (application.stage === ApplicationStages.SHORTLISTED || application.isShortlisted) chips.push(MakeTextElement('span', 'badge screening-shortlisted', 'Shortlisted'));
    if (application.stage === ApplicationStages.REJECTION_RECOMMENDED) chips.push(MakeTextElement('span', 'badge badge-needs-info', 'Rejection recommended'));
    if (application.stage === ApplicationStages.NOT_SELECTED) chips.push(MakeTextElement('span', 'badge badge-withdrawn', 'Not selected'));
    if (application.stage === ApplicationStages.HIRED) chips.push(MakeTextElement('span', 'badge badge-filled', 'Hired'));
    return chips;
  }

  // I choose which edge colour and look a card gets from the application's stage.
  function GetCardClassName(application) {
    const classNames = ['app-card'];
    if (application.stage === ApplicationStages.SHORTLISTED) classNames.push('is-shortlisted');
    if (application.stage === ApplicationStages.REJECTION_RECOMMENDED) classNames.push('is-pending');
    if (application.stage === ApplicationStages.NOT_SELECTED || application.stage === ApplicationStages.HIRED) classNames.push('is-closed');
    return classNames.join(' ');
  }

  // I build the evidence area: vacancy skills on the left and the anonymised profile on the right.
  function BuildEvidenceDetails(application, wasOpen) {
    const details = document.createElement('details');
    details.className = 'app-card-details';
    details.open = Boolean(wasOpen);
    details.appendChild(MakeTextElement('summary', '', 'Evidence and profile'));
    const grid = document.createElement('div');
    grid.className = 'evidence-grid';
    const skillColumn = document.createElement('div');
    skillColumn.className = 'evidence-column';
    skillColumn.appendChild(MakeTextElement('h4', '', 'Vacancy skills'));
    skillColumn.appendChild(BuildJudgementList(application.judgements));
    const profileColumn = document.createElement('div');
    profileColumn.className = 'evidence-column';
    profileColumn.appendChild(MakeTextElement('h4', '', 'Anonymised profile'));
    ProfileSectionTitles.forEach((section) => profileColumn.appendChild(BuildProfileSection(section, application.profile[section.key] || [])));
    grid.append(skillColumn, profileColumn);
    details.appendChild(grid);
    return details;
  }

  // I build one card. The quick actions are on the card; the reason forms open underneath them, one at a time,
  // and the long evidence stays folded away until HR asks for it.
  function BuildApplicationCard(application, wasOpen) {
    const card = document.createElement('article');
    card.className = GetCardClassName(application);
    card.setAttribute('aria-label', application.label + ', rank ' + application.rank);

    const main = document.createElement('div');
    main.className = 'app-card-main';
    const rankTile = document.createElement('div');
    rankTile.className = 'rank-tile';
    rankTile.appendChild(MakeTextElement('span', 'rank-caption', 'Rank'));
    rankTile.appendChild(MakeTextElement('span', 'rank-number', String(application.rank)));

    const body = document.createElement('div');
    body.className = 'app-card-body';
    const title = document.createElement('div');
    title.className = 'app-card-title';
    title.appendChild(MakeTextElement('h3', 'app-card-name screening-label', application.label));
    BuildStageChips(application).forEach((chip) => title.appendChild(chip));
    if (application.scoredByPerson) title.appendChild(MakeTextElement('span', 'badge', 'Scored by a person'));
    const scores = document.createElement('div');
    scores.className = 'score-row';
    scores.appendChild(BuildScoreItem('Must-have', application.mustHaveCoverage, true));
    scores.appendChild(BuildScoreItem('Overall', application.overallScore, false));
    body.append(title, scores, BuildSkillSummary(application.judgements));
    if (application.stage === ApplicationStages.REJECTION_RECOMMENDED || application.stage === ApplicationStages.NOT_SELECTED) {
      const prefix = application.stage === ApplicationStages.REJECTION_RECOMMENDED ? 'Rejection recommended: ' : 'Not selected: ';
      const heading = application.isRejectionHeld ? 'Rejection held until the vacancy closes: ' : prefix;
      body.appendChild(MakeTextElement('p', 'app-card-note', heading + (application.rejectionReason || 'no reason given')));
    }

    const actions = document.createElement('div');
    actions.className = 'app-card-actions';
    const message = document.createElement('p');
    message.className = 'app-card-message';
    message.dataset.baseClass = 'app-card-message';
    const panelSlot = document.createElement('div');
    panelSlot.className = 'app-card-panel';
    panelSlot.id = 'card-panel-' + application.applicationId;
    panelSlot.hidden = true;
    let openPanelName = '';
    const triggerButtons = [];

    // I close whichever form is open under this card.
    function ClosePanel() {
      panelSlot.replaceChildren();
      panelSlot.hidden = true;
      openPanelName = '';
      triggerButtons.forEach((button) => button.setAttribute('aria-expanded', 'false'));
    }

    // I open one form under the card, or close it if it is already open, and move the keyboard into it.
    function TogglePanel(panelName, triggerButton, BuildPanel) {
      if (openPanelName === panelName) { ClosePanel(); triggerButton.focus(); return; }
      ClosePanel();
      ShowRowMessage(message, '', false);
      openPanelName = panelName;
      panelSlot.appendChild(BuildPanel());
      panelSlot.hidden = false;
      triggerButton.setAttribute('aria-expanded', 'true');
      requestAnimationFrame(() => {
        const firstControl = panelSlot.querySelector('.select-menu-trigger, input:not([hidden]), select');
        if (firstControl) firstControl.focus();
      });
    }

    // I add a button that opens one of the forms under this card.
    function AddPanelTrigger(label, className, panelName, BuildPanel) {
      const button = MakeButton(label, className, () => TogglePanel(panelName, button, BuildPanel));
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-controls', panelSlot.id);
      triggerButtons.push(button);
      actions.appendChild(button);
    }

    if (application.stage === ApplicationStages.RECEIVED) {
      const shortlistButton = MakeButton('Shortlist', 'primary small', () => Surge.RunWithButtonDisabled(shortlistButton, async () => {
        ShowRowMessage(message, '', false);
        const result = await Surge.PostJson('/api/screening/applications/' + application.applicationId + '/shortlist', {});
        if (result.status !== 200 || !result.data || !result.data.ok) {
          ShowRowMessage(message, (result.data && result.data.error) || 'I could not shortlist this application. Please try again.', true);
          return;
        }
        Surge.ShowSuccessNotice('Application shortlisted.');
        application.isShortlisted = true;
        application.stage = ApplicationStages.SHORTLISTED;
        RefreshApplicationCard(application);
      }));
      actions.appendChild(shortlistButton);
      AddPanelTrigger('Recommend reject', 'ghost small danger', PanelNames.REJECT, () => BuildRejectionPanel(application, ClosePanel));
    } else if (application.stage === ApplicationStages.SHORTLISTED) {
      AddPanelTrigger('View contact', 'ghost small', PanelNames.REVEAL, () => BuildRevealPanel(application));
      AddPanelTrigger('Question pack', 'ghost small', PanelNames.QUESTIONS, () => Surge.QuestionPacks.BuildHrPanel(application));
      AddPanelTrigger('Recommend reject', 'ghost small danger', PanelNames.REJECT, () => BuildRejectionPanel(application, ClosePanel));
    } else if (application.stage === ApplicationStages.REJECTION_RECOMMENDED && !application.isRejectionHeld) {
      const withdrawButton = MakeButton('Withdraw recommendation', 'ghost small', () => Surge.RunWithButtonDisabled(withdrawButton, async () => {
        const outcome = await SendRejectionAction(application, RejectionActions.WITHDRAW, '');
        if (!outcome.ok) ShowRowMessage(message, outcome.error, true);
      }));
      actions.appendChild(withdrawButton);
    }

    main.append(rankTile, body, actions);
    card.append(main, message, panelSlot, BuildEvidenceDetails(application, wasOpen));
    return card;
  }

  // I say whether one application passes the status chip, the Ties only switch and the search box.
  function MatchesFilters(application) {
    const stageFilter = StageFilters.find((filter) => filter.key === activeStageKey);
    if (stageFilter && stageFilter.stages && !stageFilter.stages.includes(application.stage)) return false;
    if (showTiedOnly && !application.isTied) return false;
    if (!searchText) return true;
    if (/^#?\d+$/.test(searchText)) return String(application.applicationId) === searchText.replace('#', '');
    return application.label.toLowerCase().includes(searchText);
  }

  // I update the counts on the chips, which chip is pressed, and the "Showing x of y" line.
  function UpdateFilterBar(shownCount) {
    StageFilters.forEach((filter) => {
      const entry = stageChipButtons.get(filter.key);
      const count = loadedApplications.filter((application) => !filter.stages || filter.stages.includes(application.stage)).length;
      entry.count.textContent = String(count);
      entry.button.setAttribute('aria-pressed', filter.key === activeStageKey ? 'true' : 'false');
    });
    tiedChipButton.button.setAttribute('aria-pressed', showTiedOnly ? 'true' : 'false');
    tiedChipButton.count.textContent = String(loadedApplications.filter((application) => application.isTied).length);
    manualChipButton.count.textContent = String(manualReviewCount);
    manualChipButton.button.hidden = !manualReviewCount;
    summaryLine.textContent = loadedApplications.length ? 'Showing ' + shownCount + ' of ' + loadedApplications.length + ' applications' : '';
  }

  // Filters live in the address (?vacancy=3&status=SHORTLISTED&ties=1&q=12), so a reload or a shared link brings them back.
  // They change often, so I replace the address instead of adding history entries.
  let addressFiltersToApply = null;

  function WriteAddress() {
    Surge.PageState.Replace({
      vacancy: picker.value,
      status: activeStageKey === AllStagesFilterKey ? '' : activeStageKey,
      ties: showTiedOnly ? '1' : '',
      q: searchBox.value.trim(),
    });
  }

  // I read the filters from an address once, and apply them after the vacancy's list has loaded and been reset.
  function ReadFiltersFromAddress(params) {
    const status = params.get('status') || '';
    return {
      status: StageFilters.some((filter) => filter.key === status) ? status : AllStagesFilterKey,
      ties: params.get('ties') === '1',
      q: (params.get('q') || '').slice(0, 100),
    };
  }

  function ApplyFilterValues(values) {
    activeStageKey = values.status;
    showTiedOnly = values.ties;
    searchBox.value = values.q;
    searchText = values.q.trim().toLowerCase();
  }

  // I put every filter back to its starting point.
  function ResetFilters() {
    activeStageKey = AllStagesFilterKey;
    showTiedOnly = false;
    searchText = '';
    searchBox.value = '';
  }

  // I draw the cards that pass the filters, or an explanation when none do.
  function DrawApplicationList() {
    WriteAddress();
    rankedSection.replaceChildren();
    cardElements.clear();
    if (!loadedApplications.length) {
      rankedSection.appendChild(MakeTextElement('p', 'hint', 'No scored applications yet for this vacancy.'));
      UpdateFilterBar(0);
      return;
    }
    rankedSection.appendChild(MakeTextElement('p', 'hint screening-tie-hint', 'Tied applications share a rank. Their order on screen means nothing.'));
    const matches = loadedApplications.filter(MatchesFilters);
    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-results';
      empty.appendChild(MakeTextElement('p', '', 'No applications match these filters.'));
      empty.appendChild(MakeButton('Clear filters', 'ghost small', () => { ResetFilters(); DrawApplicationList(); }));
      rankedSection.appendChild(empty);
      UpdateFilterBar(0);
      return;
    }
    listElement = document.createElement('div');
    listElement.className = 'app-list';
    matches.forEach((application) => {
      const card = BuildApplicationCard(application, false);
      cardElements.set(application.applicationId, card);
      listElement.appendChild(card);
    });
    rankedSection.appendChild(listElement);
    UpdateFilterBar(matches.length);
  }

  // I rebuild one card in place after a change, so HR keeps their place in the list. If the card no longer passes
  // the filters (for example it was shortlisted while "To review" is on), I take it out of the list.
  function RefreshApplicationCard(application) {
    const oldCard = cardElements.get(application.applicationId);
    if (!oldCard) { DrawApplicationList(); return; }
    const wasOpen = oldCard.querySelector('.app-card-details').open;
    if (MatchesFilters(application)) {
      const newCard = BuildApplicationCard(application, wasOpen);
      oldCard.replaceWith(newCard);
      cardElements.set(application.applicationId, newCard);
      // The button HR just pressed is gone, so I put the keyboard on the card's first new action instead of losing it.
      const firstAction = newCard.querySelector('.app-card-actions button');
      if (firstAction) firstAction.focus();
    } else {
      oldCard.remove();
      cardElements.delete(application.applicationId);
    }
    UpdateFilterBar(cardElements.size);
    if (!cardElements.size) DrawApplicationList();
  }

  // I build one chip button for the filter bar, with its label and a count.
  function BuildFilterChip(label, onClick) {
    const button = MakeButton('', 'filter-chip', onClick);
    button.appendChild(MakeTextElement('span', '', label));
    const count = MakeTextElement('span', 'filter-chip-count', '0');
    button.appendChild(count);
    return { button, count };
  }

  // I build the status chips, the Ties only switch and the manual-review shortcut once, then only update them.
  function BuildFilterChips() {
    StageFilters.forEach((filter) => {
      const entry = BuildFilterChip(filter.label, () => { activeStageKey = filter.key; DrawApplicationList(); });
      stageChipButtons.set(filter.key, entry);
      filterChipArea.appendChild(entry.button);
    });
    filterChipArea.appendChild(Object.assign(document.createElement('span'), { className: 'filter-chip-divider' }));
    tiedChipButton = BuildFilterChip('Ties only', () => { showTiedOnly = !showTiedOnly; DrawApplicationList(); });
    filterChipArea.appendChild(tiedChipButton.button);
    manualChipButton = BuildFilterChip('Needs manual review', () => {
      const behavior = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      manualSection.scrollIntoView({ behavior, block: 'start' });
      manualHeading.focus();
    });
    manualChipButton.button.hidden = true;
    filterChipArea.appendChild(manualChipButton.button);
  }

  // I draw the ranked list, the manual-review group and the notices for one vacancy. When the list is only being
  // refreshed after an action I keep HR's filters; for a different vacancy I start again from "All".
  function ShowApplications(data, keepFilters) {
    revealReasons = Array.isArray(data.revealReasons) ? data.revealReasons : [];
    canSendTestEmail = data.canSendTestEmail === true;
    loadedApplications = data.rankedApplications;
    manualReviewCount = data.applicationsNeedingManualReview.length;
    if (!keepFilters) ResetFilters();
    if (addressFiltersToApply) { ApplyFilterValues(addressFiltersToApply); addressFiltersToApply = null; }
    searchBox.disabled = false;
    manualList.replaceChildren();
    DrawApplicationList();
    manualSection.hidden = !manualReviewCount;
    data.applicationsNeedingManualReview.forEach((application) => {
      const item = document.createElement('li');
      item.appendChild(MakeTextElement('strong', '', application.label));
      item.appendChild(MakeTextElement('span', 'hint', application.reason));
      const panel = document.createElement('div');
      panel.className = 'manual-panel';
      item.append(MakeButton('Review', 'ghost', () => {
        window.SurgeManualReview.Open(application.applicationId, panel, () => LoadApplications(picker.value, true));
      }), panel);
      manualList.appendChild(item);
    });
    const waiting = data.unassessedApplicationCount;
    notice.hidden = !waiting;
    notice.textContent = waiting ? waiting + (waiting === 1 ? ' application is' : ' applications are') + ' still being assessed or failed, so ' + (waiting === 1 ? 'it is' : 'they are') + ' not listed here yet.' : '';
  }

  // I load one vacancy's list. I ignore an answer that arrives after HR has already picked a different vacancy.
  async function LoadApplications(vacancyId, keepFilters) {
    latestRequestNumber += 1;
    const thisRequestNumber = latestRequestNumber;
    ShowError('');
    if (!keepFilters) {
      rankedSection.replaceChildren();
      manualSection.hidden = true;
      notice.hidden = true;
    }
    // A refresh after an action keeps the list on screen, so I only mark it busy. The loading line and its skeleton
    // are for a first load, where they sit in the empty space the cards will fill.
    if (keepFilters) rankedSection.setAttribute('aria-busy', 'true');
    else SetLoading(true, 'Loading applications…');
    const result = await Surge.GetJson('/api/screening/vacancies/' + encodeURIComponent(vacancyId) + '/applications');
    if (thisRequestNumber !== latestRequestNumber) return;
    SetLoading(false);
    if (result.status !== 200 || !result.data) {
      ShowLoadError((result.data && result.data.error) || 'I could not load the applications. Please try again.', () => LoadApplications(vacancyId, keepFilters));
      return;
    }
    ShowApplications(result.data, Boolean(keepFilters));
    const chosen = picker.selectedOptions && picker.selectedOptions[0] ? picker.selectedOptions[0].textContent : '';
    Surge.SetCrumbDetail(chosen);
    Surge.PageState.SetTitle(chosen);
  }

  // I fill the picker with the open vacancies and load the first one.
  async function LoadVacancies() {
    const result = await Surge.GetJson('/api/screening/vacancies');
    if (result.status !== 200 || !result.data) {
      SetLoading(false);
      ShowLoadError((result.data && result.data.error) || 'I could not load the open vacancies. Please try again.', RetryLoadVacancies);
      return;
    }
    const vacancies = result.data.vacancies;
    if (!vacancies.length) {
      SetLoading(false);
      rankedSection.appendChild(MakeTextElement('p', 'hint', 'There are no open vacancies to screen yet.'));
      return;
    }
    ShowError('');
    if (picker.options.length) picker.replaceChildren();
    vacancies.forEach((vacancy) => {
      const option = document.createElement('option');
      option.value = String(vacancy.id);
      option.textContent = vacancy.jobTitle + ' (' + String(vacancy.seniority).toLowerCase() + ')';
      picker.appendChild(option);
    });
    picker.disabled = false;
    // A vacancy named in the address wins when it is still open; otherwise the first one shows, as before.
    const params = Surge.PageState.Read();
    const wanted = params.get('vacancy');
    if (wanted && Array.from(picker.options).some((option) => option.value === wanted)) {
      picker.value = wanted;
      addressFiltersToApply = ReadFiltersFromAddress(params);
    }
    if (!vacancyHandlersBound) {
      vacancyHandlersBound = true;
      picker.addEventListener('change', () => LoadApplications(picker.value, false));
    }
    // Back or Forward onto another state of this page: show the vacancy and filters that the address now names.
    if (!popStateBound) Surge.PageState.OnPopState((query) => {
      const vacancy = query.get('vacancy');
      if (vacancy && vacancy !== picker.value && Array.from(picker.options).some((option) => option.value === vacancy)) {
        picker.value = vacancy;
        addressFiltersToApply = ReadFiltersFromAddress(query);
        LoadApplications(picker.value, false);
      } else {
        ApplyFilterValues(ReadFiltersFromAddress(query));
        DrawApplicationList();
      }
    });
    popStateBound = true;
    await LoadApplications(picker.value, false);
  }

  // I run the vacancy load again for the Retry button and show the loading line while it runs.
  async function RetryLoadVacancies() {
    SetLoading(true, 'Loading open vacancies…');
    try {
      await LoadVacancies();
    } catch (error) {
      SetLoading(false);
      ShowLoadError('I could not load the screening list. Please try again.', RetryLoadVacancies);
    }
  }

  BuildFilterChips();
  UpdateFilterBar(0);
  assessmentQueueButton.addEventListener('click', () => {
    RetryFailedAssessments().catch(() => {
      queueRetryInProgress = false;
      assessmentQueueAction.className = 'error';
      assessmentQueueAction.textContent = 'The failed assessments could not be requeued because the server could not be reached.';
      LoadAssessmentQueueStatus().catch(() => {});
    });
  });
  LoadAssessmentQueueStatus().catch(() => {
    assessmentQueueStatus.textContent = 'Could not reach the assessment queue.';
    assessmentQueueButton.disabled = true;
  });
  // I refresh aggregate counts while HR leaves the screening page open, so a long-running retry stays visible.
  window.setInterval(() => LoadAssessmentQueueStatus().catch(() => {}), 15000);
  searchBox.addEventListener('input', () => {
    searchText = searchBox.value.trim().toLowerCase();
    DrawApplicationList();
  });
  ShowUnavailableManagers().catch(() => ShowError('I could not check the hiring managers.'));
  activityRoot.addEventListener('surge:progress-rendered', (event) => {
    const detail = event.detail || {};
    progressCounts = { active: Number(detail.active) || 0, waitingRetry: Number(detail.waitingRetry) || 0, failed: Number(detail.failed) || 0 };
    UpdateActivityStrip();
  });
  LoadVacancies().catch(() => {
    SetLoading(false);
    ShowLoadError('I could not load the screening list. Please try again.', RetryLoadVacancies);
  });
})();
