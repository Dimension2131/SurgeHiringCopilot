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
  let selectedVacancyId = null;

  // I add a vacancy card with its title, location and a link to the full advert.
  function AddVacancyCard(vacancy) {
    const card = document.createElement('article'); card.className = 'panel-box';
    const title = document.createElement('h2'); title.textContent = vacancy.jobTitle;
    const meta = document.createElement('p'); meta.className = 'hint'; meta.textContent = vacancy.location + ' · ' + vacancy.workArrangement.replaceAll('_', ' ') + ' · ' + vacancy.seniority.toLowerCase();
    const summary = document.createElement('p'); summary.textContent = vacancy.advertText.slice(0, 220) + (vacancy.advertText.length > 220 ? '…' : '');
    const link = document.createElement('a'); link.className = 'action-link'; link.href = '/vacancies?id=' + encodeURIComponent(vacancy.id); link.textContent = 'View vacancy';
    card.append(title, meta, summary, link); list.appendChild(card);
  }

  // I reveal the candidate's status-page link on both the vacancy list and detail views.
  async function SetCandidateNavigation() {
    const response = await fetch('/api/auth/me', { credentials: 'same-origin' });
    const data = response.ok ? await response.json().catch(() => null) : null;
    if (data && data.user && data.user.role === 'CANDIDATE') document.getElementById('my-applications-link').hidden = false;
  }

  // I show the right application action for the signed-in person without trusting the browser to enforce access.
  async function SetApplicationAccess(vacancyId) {
    const identityResponse = await fetch('/api/auth/me', { credentials: 'same-origin' });
    const identityData = identityResponse.ok ? await identityResponse.json().catch(() => null) : null;
    if (!identityData || !identityData.user) {
      applicationSignin.hidden = false;
      return;
    }
    const user = identityData.user;
    if (user.role !== 'CANDIDATE') {
      applicationSignin.textContent = 'Only candidate accounts can apply for vacancies.';
      applicationSignin.hidden = false;
      return;
    }
    document.getElementById('my-applications-link').hidden = false;
    if (!user.emailVerified) {
      applicationVerify.hidden = false;
      return;
    }
    const applications = await Surge.GetJson('/api/applications');
    if (applications.status === 200 && applications.data && applications.data.applications.some((item) => item.vacancyId === vacancyId)) {
      applicationMessage.textContent = 'Application received. You can view your application status on My applications.';
      applicationMessage.hidden = false;
      return;
    }
    applicationPanel.hidden = false;
  }

  // I show one vacancy without exposing requisition history, HR notes or rubric internals.
  async function ShowVacancy(id) {
    const result = await Surge.GetJson('/api/vacancies/' + encodeURIComponent(id));
    if (result.status !== 200 || !result.data || !result.data.vacancy) { Surge.ShowText(error, 'This vacancy is no longer available.'); return; }
    const vacancy = result.data.vacancy;
    selectedVacancyId = vacancy.id;
    list.hidden = true; detail.hidden = false;
    document.getElementById('vacancy-title').textContent = vacancy.jobTitle;
    document.getElementById('vacancy-meta').textContent = vacancy.location + ' · ' + vacancy.workArrangement.replaceAll('_', ' ') + ' · ' + vacancy.seniority.toLowerCase() + ' · ' + vacancy.positions + ' position(s)';
    document.getElementById('vacancy-advert').textContent = vacancy.advertText;
    await SetApplicationAccess(vacancy.id);
  }

  // I submit the selected file as multipart data and let the server validate its actual file signature.
  async function SubmitApplication(event) {
    event.preventDefault();
    Surge.HideText(applicationError);
    Surge.HideText(applicationMessage);
    const button = applicationForm.querySelector('button[type="submit"]');
    const file = document.getElementById('cv-file').files[0];
    if (!file) { Surge.ShowText(applicationError, 'Choose a PDF or DOCX CV to upload.'); return; }
    if (button) button.disabled = true;
    try {
      const formData = new FormData();
      formData.append('cv', file);
      const response = await fetch('/api/vacancies/' + encodeURIComponent(selectedVacancyId) + '/applications', {
        method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'SurgeApp' }, body: formData,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        Surge.ShowText(applicationError, data && data.error ? data.error : 'Your application could not be submitted. Please try again.');
        return;
      }
      applicationForm.reset();
      applicationPanel.hidden = true;
      Surge.ShowText(applicationMessage, 'Application received. You can view your application status on My applications.');
      document.getElementById('my-applications-link').hidden = false;
    } catch (error) {
      Surge.ShowText(applicationError, 'Could not reach the server. Please try again.');
    } finally {
      if (button) button.disabled = false;
    }
  }

  // I load the public list and open a selected vacancy when the URL includes its id.
  async function LoadVacancies() {
    applicationForm.addEventListener('submit', SubmitApplication);
    await SetCandidateNavigation();
    const params = new URLSearchParams(window.location.search);
    const selected = params.get('id');
    if (selected) { await ShowVacancy(selected); return; }
    const result = await Surge.GetJson('/api/vacancies');
    if (result.status !== 200 || !result.data) { Surge.ShowText(error, 'Could not load vacancies. Please try again.'); return; }
    if (!result.data.vacancies.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'There are no open vacancies at the moment. Please check again soon.'; list.appendChild(empty); return; }
    result.data.vacancies.forEach(AddVacancyCard);
  }
  LoadVacancies().catch(() => Surge.ShowText(error, 'Could not reach the server. Please try again.'));
}());
