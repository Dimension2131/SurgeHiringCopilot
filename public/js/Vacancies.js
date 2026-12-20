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

  function AppendAdvertInlineText(element, value) {
    String(value).split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
      const bold = /^\*\*(.+)\*\*$/.exec(part);
      if (bold) {
        const strong = document.createElement('strong');
        strong.textContent = bold[1];
        element.appendChild(strong);
      } else {
        element.appendChild(document.createTextNode(part.replace(/\\([*_`])/g, '$1')));
      }
    });
  }

  function RenderAdvert(target, text, jobTitle) {
    target.replaceChildren();
    let list = null;
    let hasSeenTitle = false;
    String(text || '').split(/\r?\n/).forEach((line) => {
      const clean = line.trim();
      if (!clean) { list = null; return; }
      const markdownHeading = /^(#{1,3})\s+(.+)$/.exec(clean);
      const normalized = clean.replace(/^\*\*|\*\*$/g, '');
      const plainHeading = /^(role details|about the opportunity|about the role|responsibilities|what you will do|essential skills|nice-to-have skills|nice to have|experience|requirements)$/i.exec(normalized);
      if (markdownHeading || plainHeading) {
        list = null;
        const headingText = markdownHeading ? markdownHeading[2].replace(/\*\*/g, '') : plainHeading[1];
        if (markdownHeading && markdownHeading[1].length === 1 && !hasSeenTitle) {
          hasSeenTitle = true;
          if (String(headingText).toLowerCase() === String(jobTitle || '').toLowerCase()) return;
        }
        const heading = document.createElement('h3');
        heading.textContent = headingText;
        target.appendChild(heading);
      } else if (/^[-•*]\s+/.test(clean)) {
        if (!list) { list = document.createElement('ul'); target.appendChild(list); }
        const item = document.createElement('li');
        AppendAdvertInlineText(item, clean.replace(/^[-•*]\s+/, ''));
        list.appendChild(item);
      } else {
        list = null;
        const paragraph = document.createElement('p');
        AppendAdvertInlineText(paragraph, clean.replace(/^\*\*(.+)\*\*$/, '$1'));
        target.appendChild(paragraph);
      }
    });
  }

  function ExtractAdvertSummary(advertText) {
    const lines = String(advertText || '').split(/\r?\n/);
    let inAbout = false;
    const about = [];
    for (const line of lines) {
      const clean = line.trim();
      if (!clean) {
        if (inAbout && about.length) break;
        continue;
      }
      const heading = /^(#{1,3})\s+(.+)$/.exec(clean);
      if (heading) {
        if (inAbout) break;
        if (/^about (the opportunity|the role)$/i.test(heading[2])) inAbout = true;
        continue;
      }
      if (!inAbout) continue;
      if (/^[-•*]\s+/.test(clean)) break;
      about.push(clean.replace(/\*\*(.+?)\*\*/g, '$1'));
    }
    const plain = (about.length ? about : lines.filter((line) => line.trim() && !/^\s*#{1,3}\s+/.test(line)).slice(0, 3))
      .join(' ').replace(/^[-•*]\s+/, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\s+/g, ' ').trim();
    return plain.slice(0, 220) + (plain.length > 220 ? '…' : '');
  }

  function AddVacancyCard(vacancy) {
    const card = document.createElement('article'); card.className = 'panel-box';
    const title = document.createElement('h2'); title.textContent = vacancy.jobTitle;
    const meta = document.createElement('p'); meta.className = 'hint'; meta.textContent = vacancy.location + ' · ' + vacancy.workArrangement.replaceAll('_', ' ') + ' · ' + vacancy.seniority.toLowerCase();
    const summary = document.createElement('p'); summary.textContent = ExtractAdvertSummary(vacancy.advertText);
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
    const vacancyMeta = document.getElementById('vacancy-meta');
    vacancyMeta.textContent = vacancy.location + ' · ' + vacancy.workArrangement.replaceAll('_', ' ') + ' · ' + vacancy.seniority.toLowerCase() + ' · ' + vacancy.positions + ' position(s)';
    vacancyMeta.hidden = /^(?:#{1,3}\s*)?role details\s*$/im.test(vacancy.advertText);
    RenderAdvert(document.getElementById('vacancy-advert'), vacancy.advertText, vacancy.jobTitle);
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
