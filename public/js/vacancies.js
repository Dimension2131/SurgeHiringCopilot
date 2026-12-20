'use strict';

(function InitialiseVacanciesPage() {
  const list = document.getElementById('vacancy-list');
  const detail = document.getElementById('vacancy-detail');
  const error = document.getElementById('vacancy-error');
  const applicationPanel = document.getElementById('application-panel');
  const applicationForm = document.getElementById('application-form');
  const applicationMessage = document.getElementById('application-message');
  const applicationError = document.getElementById('application-error');
  const applicationSignin = document.getElementById('application-signin');
  const applicationVerify = document.getElementById('application-verify');
  const uploadStatus = document.getElementById('application-upload');
  const uploadProgress = document.getElementById('application-progress');
  const uploadText = document.getElementById('application-progress-text');
  const successCard = document.getElementById('application-success');
  let selectedVacancyId = null;
  let signedInUser = null;

  function AddVacancyCard(vacancy) {
    const card = document.createElement('article'); card.className = 'panel-box';
    const title = document.createElement('h2'); title.textContent = vacancy.jobTitle;
    const meta = document.createElement('p'); meta.className = 'hint'; meta.textContent = vacancy.location + ' · ' + vacancy.workArrangement.replaceAll('_', ' ') + ' · ' + vacancy.seniority.toLowerCase();
    const summary = document.createElement('p'); summary.textContent = vacancy.advertText.slice(0, 220) + (vacancy.advertText.length > 220 ? '…' : '');
    const link = document.createElement('a'); link.className = 'button-link primary-link'; link.href = '/vacancies?id=' + encodeURIComponent(vacancy.id); link.textContent = 'View vacancy';
    card.append(title, meta, summary, link); list.appendChild(card);
  }

  async function LoadSignedInUser() {
    const identity = await Surge.GetCurrentUser();
    signedInUser = identity.status === 200 && identity.data ? identity.data.user : null;
  }

  async function SetApplicationAccess(vacancyId) {
    if (!signedInUser) {
      applicationSignin.hidden = false;
      return;
    }
    const user = signedInUser;
    if (user.role !== 'CANDIDATE') {
      applicationSignin.textContent = 'Only candidate accounts can apply for vacancies.';
      applicationSignin.hidden = false;
      return;
    }
    if (!user.emailVerified) {
      applicationVerify.hidden = false;
      const resend = document.getElementById('application-resend');
      resend.addEventListener('click', () => Surge.ResendVerification(resend, document.getElementById('application-resend-message')));
      return;
    }
    const applications = await Surge.GetJson('/api/applications');
    if (applications.status === 200 && applications.data && applications.data.applications.some((item) => item.vacancyId === vacancyId)) {
      applicationMessage.textContent = 'Application received. You can view your application status in My applications.';
      applicationMessage.hidden = false;
      document.getElementById('application-status-link').hidden = false;
      return;
    }
    applicationPanel.hidden = false;
  }

  async function ShowVacancy(id) {
    const result = await Surge.GetJson('/api/vacancies/' + encodeURIComponent(id));
    if (result.status !== 200 || !result.data || !result.data.vacancy) { Surge.ShowText(error, 'This vacancy is no longer available. Use Careers above to see the open vacancies.'); return; }
    const vacancy = result.data.vacancy;
    selectedVacancyId = vacancy.id;
    list.hidden = true; detail.hidden = false;
    document.getElementById('crumb-careers').removeAttribute('aria-current');
    document.getElementById('crumb-vacancy-title').textContent = vacancy.jobTitle;
    Surge.PageState.SetTitle(vacancy.jobTitle);
    document.getElementById('crumb-vacancy').hidden = false;
    document.getElementById('vacancy-title').textContent = vacancy.jobTitle;
    document.getElementById('vacancy-meta').textContent = vacancy.location + ' · ' + vacancy.workArrangement.replaceAll('_', ' ') + ' · ' + vacancy.seniority.toLowerCase() + ' · ' + vacancy.positions + ' position(s)';
    document.getElementById('vacancy-advert').textContent = vacancy.advertText;
    await SetApplicationAccess(vacancy.id);
    document.getElementById('vacancy-title').focus();
  }

  function UploadCv(url, file, onProgress) {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('POST', url);
      request.withCredentials = true;
      request.setRequestHeader('X-Requested-With', Surge.Brand.requestMarker);
      request.upload.addEventListener('progress', (event) => { if (event.lengthComputable) onProgress(event.loaded / event.total); });
      request.upload.addEventListener('load', () => onProgress(1));
      request.addEventListener('load', () => {
        let data = null;
        try { data = JSON.parse(request.responseText); } catch (parseError) { data = null; }
        resolve({ status: request.status, data });
      });
      request.addEventListener('error', () => reject(new Error('network')));
      request.addEventListener('abort', () => reject(new Error('aborted')));
      request.addEventListener('timeout', () => reject(new Error('timeout')));
      const formData = new FormData();
      formData.append('cv', file);
      request.send(formData);
    });
  }

  function ShowUploadProgress(fraction) {
    uploadStatus.hidden = false;
    if (fraction >= 1) {
      uploadProgress.removeAttribute('value');
      uploadText.textContent = 'Upload finished. Checking your CV…';
      return;
    }
    const percent = Math.round(fraction * 100);
    uploadProgress.value = percent;
    uploadText.textContent = 'Uploading your CV… ' + percent + '%';
  }

  function ShowApplicationReceived() {
    applicationForm.reset();
    applicationPanel.hidden = true;
    successCard.classList.remove('is-drawn');
    successCard.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => successCard.classList.add('is-drawn')));
    Surge.ShowText(applicationMessage, 'You can follow it in My applications.');
    document.getElementById('application-status-link').hidden = false;
    successCard.querySelector('h3').setAttribute('tabindex', '-1');
    successCard.querySelector('h3').focus();
  }

  async function SendApplication(file) {
    Surge.HideText(applicationError);
    Surge.HideText(applicationMessage);
    const button = applicationForm.querySelector('button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = 'Submitting…'; }
    applicationForm.setAttribute('aria-busy', 'true');
    ShowUploadProgress(0);
    try {
      const result = await UploadCv('/api/vacancies/' + encodeURIComponent(selectedVacancyId) + '/applications', file, ShowUploadProgress);
      uploadStatus.hidden = true;
      if (result.status < 200 || result.status >= 300) {
        const fallback = 'Your application could not be submitted. Your CV was not saved.';
        const message = result.data && result.data.error ? result.data.error : fallback;
        Surge.ShowRetryableError(applicationError, message, Surge.IsRetryableStatus(result.status) ? () => SendApplication(file) : null);
        return;
      }
      ShowApplicationReceived();
    } catch (uploadError) {
      uploadStatus.hidden = true;
      Surge.ShowRetryableError(applicationError, 'The upload did not finish, so your application was not sent. Check your connection and try again.', () => SendApplication(file));
    } finally {
      if (button) { button.disabled = false; button.textContent = 'Submit application'; }
      applicationForm.removeAttribute('aria-busy');
    }
  }

  function SubmitApplication(event) {
    event.preventDefault();
    const file = document.getElementById('cv-file').files[0];
    if (!file) { Surge.ShowText(applicationError, 'Choose a PDF or DOCX CV to upload.'); return Promise.resolve(); }
    return SendApplication(file);
  }

  function ShowNoVacancies(rechecked) {
    const panel = document.createElement('div');
    panel.className = 'empty-results empty-state';
    const body = document.createElement('div');
    const heading = document.createElement('h2');
    heading.textContent = 'No open vacancies right now';
    const text = document.createElement('p');
    text.setAttribute('role', 'status');
    text.textContent = rechecked
      ? 'Still nothing open. Checked just now.'
      : 'New roles appear here as soon as they are published.';
    body.append(heading, text);
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'ghost';
    again.textContent = 'Check again';
    // The panel stays where it is while the check runs, so the page does not jump.
    again.addEventListener('click', () => {
      again.disabled = true;
      again.textContent = 'Checking…';
      RetryLoadVacancies(again);
    });
    panel.append(body, again);
    list.replaceChildren(panel);
  }

  async function LoadVacancies() {
    applicationForm.addEventListener('submit', SubmitApplication);
    try { await LoadSignedInUser(); } catch { signedInUser = null; }
    const loading = document.getElementById('vacancy-loading');
    const params = new URLSearchParams(window.location.search);
    const selected = params.get('id');
    if (selected) {
      if (loading) loading.hidden = true;
      await ShowVacancy(selected);
      return;
    }
    const result = await Surge.GetJson('/api/vacancies');
    if (loading) loading.hidden = true;
    if (result.status !== 200 || !result.data) { Surge.ShowRetryableError(error, 'Could not load vacancies. Please try again.', RetryLoadVacancies); return; }
    if (!result.data.vacancies.length) { ShowNoVacancies(); return; }
    result.data.vacancies.forEach(AddVacancyCard);
  }
  async function RetryLoadVacancies(trigger) {
    // Called from the "Check again" button: keep the panel in place and only change the button.
    // Otherwise (the error banner's Retry), show the page's loading message as before.
    const fromButton = trigger instanceof HTMLElement;
    const loading = document.getElementById('vacancy-loading');
    if (loading && !fromButton) loading.hidden = false;
    const RestoreButton = () => {
      if (fromButton && trigger.isConnected) { trigger.disabled = false; trigger.textContent = 'Check again'; }
    };
    try {
      const result = await Surge.GetJson('/api/vacancies');
      if (loading) loading.hidden = true;
      if (result.status !== 200 || !result.data) { RestoreButton(); Surge.ShowRetryableError(error, 'Could not load vacancies. Please try again.', RetryLoadVacancies); return; }
      if (!result.data.vacancies.length) { ShowNoVacancies(fromButton); return; }
      list.replaceChildren();
      result.data.vacancies.forEach(AddVacancyCard);
    } catch (loadError) {
      if (loading) loading.hidden = true;
      RestoreButton();
      Surge.ShowRetryableError(error, 'Could not reach the server. Please try again.', RetryLoadVacancies);
    }
  }
  LoadVacancies().catch(() => Surge.ShowRetryableError(error, 'Could not reach the server. Please try again.', RetryLoadVacancies));
}());
