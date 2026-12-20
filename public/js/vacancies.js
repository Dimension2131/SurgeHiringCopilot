'use strict';

// I render public vacancy information with textContent so advert text is never interpreted as HTML.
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

  // I add a vacancy card with its title, location and a link to the full advert.
  function AddVacancyCard(vacancy) {
    const card = document.createElement('article'); card.className = 'panel-box';
    const title = document.createElement('h2'); title.textContent = vacancy.jobTitle;
    const meta = document.createElement('p'); meta.className = 'hint'; meta.textContent = vacancy.location + ' · ' + vacancy.workArrangement.replaceAll('_', ' ') + ' · ' + vacancy.seniority.toLowerCase();
    const summary = document.createElement('p'); summary.textContent = vacancy.advertText.slice(0, 220) + (vacancy.advertText.length > 220 ? '…' : '');
    const link = document.createElement('a'); link.className = 'button-link primary-link'; link.href = '/vacancies?id=' + encodeURIComponent(vacancy.id); link.textContent = 'View vacancy';
    card.append(title, meta, summary, link); list.appendChild(card);
  }

  // I reuse the shared identity response, so the menu and vacancy page do not issue duplicate account requests.
  async function LoadSignedInUser() {
    const identity = await Surge.GetCurrentUser();
    signedInUser = identity.status === 200 && identity.data ? identity.data.user : null;
  }

  // I show the right application action for the signed-in person without trusting the browser to enforce access.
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

  // I show one vacancy without exposing requisition history, HR notes or rubric internals.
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

  // I send the CV with XMLHttpRequest because fetch cannot report how much of an upload has left the browser. I resolve with
  // {status, data} for any HTTP answer and reject when the network fails, the same shape Surge.GetJson gives its callers.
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

  // I show how far the upload is. Once every byte has left, the server still reads the CV, so the line says so.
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

  // I show the one success moment: a tick that draws itself, then the words. The tick is static under reduced motion.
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

  // I send the chosen file and show the right result. The Retry button calls me again with the same file, so nothing is
  // chosen twice. A refusal about the file itself (wrong type, too big, unreadable) gets no Retry: the same file would fail again.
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

  // I read the chosen file and hand it on. The server still checks the file's real signature.
  function SubmitApplication(event) {
    event.preventDefault();
    const file = document.getElementById('cv-file').files[0];
    if (!file) { Surge.ShowText(applicationError, 'Choose a PDF or DOCX CV to upload.'); return Promise.resolve(); }
    return SendApplication(file);
  }

  // I show a real empty state with the one thing a visitor can do: look again.
  function ShowNoVacancies() {
    const panel = document.createElement('div');
    panel.className = 'empty-results empty-state';
    const body = document.createElement('div');
    const heading = document.createElement('h2');
    heading.textContent = 'No open vacancies right now';
    const text = document.createElement('p');
    text.textContent = 'New roles appear here as soon as they are published.';
    body.append(heading, text);
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'ghost';
    again.textContent = 'Check again';
    again.addEventListener('click', () => { again.disabled = true; RetryLoadVacancies(); });
    panel.append(body, again);
    list.replaceChildren(panel);
  }

  // I load the public list and open a selected vacancy when the URL includes its id.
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
  // I load the list again for the Retry button. The form listener is added once, so I only repeat the list part.
  async function RetryLoadVacancies() {
    const loading = document.getElementById('vacancy-loading');
    if (loading) loading.hidden = false;
    try {
      const result = await Surge.GetJson('/api/vacancies');
      if (loading) loading.hidden = true;
      if (result.status !== 200 || !result.data) { Surge.ShowRetryableError(error, 'Could not load vacancies. Please try again.', RetryLoadVacancies); return; }
      if (!result.data.vacancies.length) { ShowNoVacancies(); return; }
      list.replaceChildren();
      result.data.vacancies.forEach(AddVacancyCard);
    } catch (loadError) {
      if (loading) loading.hidden = true;
      Surge.ShowRetryableError(error, 'Could not reach the server. Please try again.', RetryLoadVacancies);
    }
  }
  LoadVacancies().catch(() => Surge.ShowRetryableError(error, 'Could not reach the server. Please try again.', RetryLoadVacancies));
}());
