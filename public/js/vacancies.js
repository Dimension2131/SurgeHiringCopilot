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
    document.getElementById('crumb-vacancy').hidden = false;
    document.getElementById('vacancy-title').textContent = vacancy.jobTitle;
    document.getElementById('vacancy-meta').textContent = vacancy.location + ' · ' + vacancy.workArrangement.replaceAll('_', ' ') + ' · ' + vacancy.seniority.toLowerCase() + ' · ' + vacancy.positions + ' position(s)';
    document.getElementById('vacancy-advert').textContent = vacancy.advertText;
    await SetApplicationAccess(vacancy.id);
    document.getElementById('vacancy-title').focus();
  }

  // I submit the selected file as multipart data and let the server validate its actual file signature.
  async function SubmitApplication(event) {
    event.preventDefault();
    Surge.HideText(applicationError);
    Surge.HideText(applicationMessage);
    const button = applicationForm.querySelector('button[type="submit"]');
    const file = document.getElementById('cv-file').files[0];
    if (!file) { Surge.ShowText(applicationError, 'Choose a PDF or DOCX CV to upload.'); return; }
    if (button) { button.disabled = true; button.textContent = 'Submitting…'; }
    applicationForm.setAttribute('aria-busy', 'true');
    try {
      const formData = new FormData();
      formData.append('cv', file);
      const response = await fetch('/api/vacancies/' + encodeURIComponent(selectedVacancyId) + '/applications', {
        method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': Surge.Brand.requestMarker }, body: formData,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        Surge.ShowText(applicationError, data && data.error ? data.error : 'Your application could not be submitted. Please try again.');
        return;
      }
      applicationForm.reset();
      applicationPanel.hidden = true;
      Surge.ShowText(applicationMessage, 'Application received. You can view your application status in My applications.');
      document.getElementById('application-status-link').hidden = false;
    } catch (error) {
      Surge.ShowText(applicationError, 'Could not reach the server. Please try again.');
    } finally {
      if (button) { button.disabled = false; button.textContent = 'Submit application'; }
      applicationForm.removeAttribute('aria-busy');
    }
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
    if (result.status !== 200 || !result.data) { Surge.ShowText(error, 'Could not load vacancies. Please try again.'); return; }
    if (!result.data.vacancies.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'There are no open vacancies at the moment. Please check again soon.'; list.appendChild(empty); return; }
    result.data.vacancies.forEach(AddVacancyCard);
  }
  LoadVacancies().catch(() => Surge.ShowText(error, 'Could not reach the server. Please try again.'));
}());
