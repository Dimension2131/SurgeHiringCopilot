'use strict';

// I show HR the ranked, anonymised applications for one open vacancy. Everything from the server goes onto the
// page as text, never as HTML. HR can shortlist an application here and, once it is shortlisted, ask to see the
// candidate's contact details by picking a reason. The details are shown in the row and never kept anywhere else.
(function InitialiseScreeningPage() {
  const ProfileSectionTitles = [
    { key: 'qualifications', title: 'Qualifications' },
    { key: 'experience', title: 'Experience' },
    { key: 'skills', title: 'Skills' },
    { key: 'otherSkills', title: 'Other skills' },
  ];
  const JudgementLabels = { MET: 'Met', PARTIAL: 'Partly met', NOT_FOUND: 'No evidence' };
  const CategoryLabels = { MUST_HAVE: 'Must-have', NICE_TO_HAVE: 'Nice-to-have' };
  const PercentRoundingFactor = 10; // I round to one decimal place.
  const OtherReasonMaximumCharacters = 300; // The server enforces the same limit.

  const picker = document.getElementById('screening-vacancy');
  const loading = document.getElementById('screening-loading');
  const errorBox = document.getElementById('screening-error');
  const notice = document.getElementById('screening-notice');
  const rankedSection = document.getElementById('screening-ranked');
  const manualSection = document.getElementById('screening-manual');
  const manualList = document.getElementById('screening-manual-list');
  let latestRequestNumber = 0;
  let revealReasons = [];
  let canSendTestEmail = false;
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I make a small element with plain text in it.
  function MakeTextElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    return element;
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

  // I show or hide the loading message and tell assistive technology the list is busy.
  function SetLoading(isLoading, message) {
    loading.textContent = message || '';
    loading.hidden = !isLoading;
    rankedSection.setAttribute('aria-busy', isLoading ? 'true' : 'false');
  }

  // I list one profile section (for example Experience) with the CV quotation behind each item.
  function BuildProfileSection(section, items) {
    const wrapper = document.createElement('div');
    wrapper.appendChild(MakeTextElement('h4', '', section.title));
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
    list.className = 'screening-judgement-list';
    judgements.forEach((judgement) => {
      const entry = document.createElement('li');
      const categoryText = judgement.category ? CategoryLabels[judgement.category] + ', weight ' + judgement.weight : '';
      entry.appendChild(MakeTextElement('strong', '', judgement.skillName));
      entry.appendChild(MakeTextElement('span', 'badge screening-' + judgement.judgement.toLowerCase().replace('_', '-'), JudgementLabels[judgement.judgement] || judgement.judgement));
      if (categoryText) entry.appendChild(MakeTextElement('span', 'hint', categoryText));
      const evidence = judgement.judgement === 'NOT_FOUND' ? judgement.explanation : judgement.evidenceQuote;
      entry.appendChild(MakeTextElement(judgement.judgement === 'NOT_FOUND' ? 'p' : 'blockquote', judgement.judgement === 'NOT_FOUND' ? 'hint' : 'screening-quote', evidence));
      list.appendChild(entry);
    });
    return list;
  }

  // I show a short message inside one row (a success or an error) and tell assistive technology about it.
  function ShowRowMessage(messageElement, message, isError) {
    messageElement.textContent = message || '';
    messageElement.className = isError ? 'error' : 'hint';
    messageElement.setAttribute('role', isError ? 'alert' : 'status');
  }

  // I build the box that shows a revealed name and email, with a button that clears it again.
  function BuildContactBox(contact, onHide) {
    const box = document.createElement('div');
    box.className = 'screening-contact';
    box.setAttribute('role', 'status');
    box.appendChild(MakeTextElement('p', '', 'Name: ' + contact.name));
    box.appendChild(MakeTextElement('p', '', 'Email: ' + (contact.email || 'No email on file')));
    if (contact.phoneFromCv) box.appendChild(MakeTextElement('p', '', 'Phone (found in CV, unverified): ' + contact.phoneFromCv));
    const hideButton = MakeTextElement('button', 'ghost', 'Hide contact details');
    hideButton.type = 'button';
    hideButton.addEventListener('click', onHide);
    box.appendChild(hideButton);
    return box;
  }

  // I build the test email button and show the Ethereal preview link it returns.
  function BuildTestEmailControl(application) {
    const wrapper = document.createElement('div');
    const button = MakeTextElement('button', 'ghost', 'Send test email');
    button.type = 'button';
    const message = document.createElement('p');
    button.addEventListener('click', () => Surge.RunWithButtonDisabled(button, async () => {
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

  // I warn HR about vacancies whose hiring manager cannot act, and offer a replacement.
  async function ShowUnavailableManagers() {
    const result = await Surge.GetJson('/api/screening/unavailable-managers');
    if (result.status !== 200 || !result.data) return;
    result.data.vacancies.forEach((vacancy) => {
      const box = document.createElement('div');
      box.appendChild(MakeTextElement('p', 'error', vacancy.jobTitle + ': hiring manager ' + vacancy.managerName + ' is unavailable, so rejections cannot be approved.'));
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Replacement hiring manager for ' + vacancy.jobTitle);
      vacancy.replacements.forEach((person) => {
        const option = MakeTextElement('option', '', person.displayName);
        option.value = String(person.id);
        select.appendChild(option);
      });
      const button = MakeTextElement('button', '', 'Reassign');
      button.type = 'button';
      button.addEventListener('click', () => Surge.RunWithButtonDisabled(button, async () => {
        const saved = await Surge.PostJson('/api/screening/vacancies/' + vacancy.vacancyId + '/hiring-manager', { managerId: Number(select.value) });
        if (saved.status === 200) { box.remove(); Surge.ShowSuccessNotice('Hiring manager reassigned.'); }
        else box.appendChild(MakeTextElement('p', 'error', (saved.data && saved.data.error) || 'I could not reassign.'));
      }));
      box.append(select, button);
      errorBox.before(box);
    });
  }

  // I build the reveal form for a shortlisted application: a reason list, a text box that only shows for "Other",
  // and a button. The server checks the reason again and writes the audit row before it sends anything back.
  function BuildRevealForm(application) {
    const form = document.createElement('div');
    form.className = 'screening-reveal';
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
    const showButton = MakeTextElement('button', '', 'Show contact details');
    showButton.type = 'button';
    const message = document.createElement('p');
    const resultSlot = document.createElement('div');

    reasonSelect.addEventListener('change', () => {
      const chosen = revealReasons.find((reason) => reason.code === reasonSelect.value);
      textWrapper.hidden = !(chosen && chosen.needsText);
    });
    showButton.addEventListener('click', () => Surge.RunWithButtonDisabled(showButton, async () => {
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

    [reasonLabel, reasonSelect, textWrapper, showButton, message, resultSlot].forEach((element) => form.appendChild(element));
    return form;
  }

  // I build either the reason box with its Recommend reject button, or the button that withdraws a recommendation.
  function BuildRejectionControl(application, action) {
    const wrapper = document.createElement('div');
    const reasonInput = document.createElement('input');
    if (action === 'recommend') {
      reasonInput.type = 'text';
      reasonInput.maxLength = OtherReasonMaximumCharacters;
      reasonInput.id = 'rejection-reason-' + application.applicationId;
      const label = MakeTextElement('label', '', 'Reason for recommending rejection (5 to 300 characters)');
      label.htmlFor = reasonInput.id;
      wrapper.append(label, reasonInput);
    }
    const button = MakeTextElement('button', 'ghost', action === 'recommend' ? 'Recommend reject' : 'Withdraw recommendation');
    button.type = 'button';
    const message = document.createElement('p');
    button.addEventListener('click', () => Surge.RunWithButtonDisabled(button, async () => {
      const result = await Surge.PostJson('/api/rejections/' + action + '/' + application.applicationId, { reason: reasonInput.value });
      if (result.status !== 200) {
        ShowRowMessage(message, (result.data && result.data.error) || 'I could not save that. Please try again.', true);
        return;
      }
      Surge.ShowSuccessNotice(action === 'recommend' ? 'Rejection recommended.' : 'Recommendation withdrawn.');
      await LoadApplications(picker.value);
    }));
    wrapper.append(button, message);
    return wrapper;
  }

  // I build the action area of one row: a Shortlist button before the shortlist, the reveal form after it.
  function BuildRowActions(application, onShortlisted) {
    const actions = document.createElement('div');
    actions.className = 'screening-actions';
    if (application.stage === 'NOT_SELECTED' || application.stage === 'REJECTION_RECOMMENDED') {
      const isPending = application.stage === 'REJECTION_RECOMMENDED';
      actions.appendChild(MakeTextElement('p', 'hint', (isPending ? 'Rejection recommended: ' : 'Not selected: ') + application.rejectionReason));
      if (isPending) actions.appendChild(BuildRejectionControl(application, 'withdraw'));
      return actions;
    }
    if (application.isShortlisted) {
      actions.appendChild(BuildRevealForm(application));
      actions.appendChild(BuildRejectionControl(application, 'recommend'));
      return actions;
    }
    const shortlistButton = MakeTextElement('button', '', 'Shortlist');
    shortlistButton.type = 'button';
    const message = document.createElement('p');
    shortlistButton.addEventListener('click', () => Surge.RunWithButtonDisabled(shortlistButton, async () => {
      ShowRowMessage(message, '', false);
      const result = await Surge.PostJson('/api/screening/applications/' + application.applicationId + '/shortlist', {});
      if (result.status !== 200 || !result.data || !result.data.ok) {
        ShowRowMessage(message, (result.data && result.data.error) || 'I could not shortlist this application. Please try again.', true);
        return;
      }
      Surge.ShowSuccessNotice('Application shortlisted.');
      onShortlisted();
    }));
    actions.appendChild(shortlistButton);
    actions.appendChild(message);
    actions.appendChild(BuildRejectionControl(application, 'recommend'));
    return actions;
  }

  // I build one expandable row. The summary is a native control, so the keyboard and screen readers work without extra code.
  function BuildRankedRow(application) {
    const row = document.createElement('details');
    row.className = application.stage === 'NOT_SELECTED' ? 'screening-row screening-not-selected' : 'screening-row';
    const summary = document.createElement('summary');
    summary.appendChild(MakeTextElement('span', 'screening-rank', 'Rank ' + application.rank));
    summary.appendChild(MakeTextElement('span', 'screening-label', application.label));
    if (application.isTied) summary.appendChild(MakeTextElement('span', 'badge screening-tied', 'Tied'));
    if (application.isShortlisted) summary.appendChild(MakeTextElement('span', 'badge screening-shortlisted', 'Shortlisted'));
    summary.appendChild(MakeTextElement('span', 'screening-score', 'Must-have ' + FormatPercent(application.mustHaveCoverage) + ' · Overall ' + FormatPercent(application.overallScore)));
    row.appendChild(summary);
    row.appendChild(MakeTextElement('h3', '', 'Vacancy skills'));
    row.appendChild(BuildJudgementList(application.judgements));
    row.appendChild(MakeTextElement('h3', '', 'Anonymised profile'));
    ProfileSectionTitles.forEach((section) => row.appendChild(BuildProfileSection(section, application.profile[section.key] || [])));
    // After a shortlist I rebuild this one row in place, still open, so HR does not lose their place in the list.
    row.appendChild(BuildRowActions(application, () => {
      application.isShortlisted = true;
      const updatedRow = BuildRankedRow(application);
      updatedRow.open = true;
      row.replaceWith(updatedRow);
    }));
    return row;
  }

  // I draw the ranked list, the manual-review group and the notices for one vacancy.
  function ShowApplications(data) {
    revealReasons = Array.isArray(data.revealReasons) ? data.revealReasons : [];
    canSendTestEmail = data.canSendTestEmail === true;
    rankedSection.replaceChildren();
    manualList.replaceChildren();
    if (data.rankedApplications.length) {
      rankedSection.appendChild(MakeTextElement('p', 'hint', 'Tied applications share a rank. Their order on screen means nothing.'));
      data.rankedApplications.forEach((application) => rankedSection.appendChild(BuildRankedRow(application)));
    } else {
      rankedSection.appendChild(MakeTextElement('p', 'hint', 'No scored applications yet for this vacancy.'));
    }
    manualSection.hidden = !data.applicationsNeedingManualReview.length;
    data.applicationsNeedingManualReview.forEach((application) => {
      const item = document.createElement('li');
      item.appendChild(MakeTextElement('strong', '', application.label));
      item.appendChild(MakeTextElement('span', 'hint', ' ' + application.reason));
      manualList.appendChild(item);
    });
    const waiting = data.unassessedApplicationCount;
    notice.hidden = !waiting;
    notice.textContent = waiting ? waiting + (waiting === 1 ? ' application is' : ' applications are') + ' still being assessed or failed, so ' + (waiting === 1 ? 'it is' : 'they are') + ' not listed here yet.' : '';
  }

  // I load one vacancy's list. I ignore an answer that arrives after HR has already picked a different vacancy.
  async function LoadApplications(vacancyId) {
    latestRequestNumber += 1;
    const thisRequestNumber = latestRequestNumber;
    ShowError('');
    rankedSection.replaceChildren();
    manualSection.hidden = true;
    notice.hidden = true;
    SetLoading(true, 'Loading applications…');
    const result = await Surge.GetJson('/api/screening/vacancies/' + encodeURIComponent(vacancyId) + '/applications');
    if (thisRequestNumber !== latestRequestNumber) return;
    SetLoading(false);
    if (result.status !== 200 || !result.data) {
      ShowError((result.data && result.data.error) || 'I could not load the applications. Please try again.');
      return;
    }
    ShowApplications(result.data);
  }

  // I fill the picker with the open vacancies and load the first one.
  async function LoadVacancies() {
    const result = await Surge.GetJson('/api/screening/vacancies');
    if (result.status !== 200 || !result.data) {
      SetLoading(false);
      ShowError((result.data && result.data.error) || 'I could not load the open vacancies. Please try again.');
      return;
    }
    const vacancies = result.data.vacancies;
    if (!vacancies.length) {
      SetLoading(false);
      rankedSection.appendChild(MakeTextElement('p', 'hint', 'There are no open vacancies to screen yet.'));
      return;
    }
    vacancies.forEach((vacancy) => {
      const option = document.createElement('option');
      option.value = String(vacancy.id);
      option.textContent = vacancy.jobTitle + ' (' + String(vacancy.seniority).toLowerCase() + ')';
      picker.appendChild(option);
    });
    picker.disabled = false;
    picker.addEventListener('change', () => LoadApplications(picker.value));
    await LoadApplications(picker.value);
  }

  ShowUnavailableManagers().catch(() => ShowError('I could not check the hiring managers.'));
  LoadVacancies().catch(() => {
    SetLoading(false);
    ShowError('I could not load the screening list. Please try again.');
  });
})();
