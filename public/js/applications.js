'use strict';

// I show only the current candidate's application status and never load CV contents into the browser.
(function InitialiseApplicationsPage() {
  const list = document.getElementById('applications-list');
  const error = document.getElementById('applications-error');
  const loading = document.getElementById('applications-loading');
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I add one status card using text nodes so job titles remain plain text.
  function AddApplication(application) {
    const card = document.createElement('article');
    card.className = 'panel-box application-card';
    const title = document.createElement('h2');
    title.textContent = application.jobTitle;
    const meta = document.createElement('p');
    meta.className = 'hint';
    meta.textContent = [application.location, application.seniority.toLowerCase()].filter(Boolean).join(' · ');
    const status = document.createElement('p');
    status.className = 'application-status';
    status.textContent = application.statusLabel;
    const date = document.createElement('p');
    date.className = 'hint';
    date.textContent = 'Submitted ' + new Date(application.submittedAt).toLocaleString();
    card.append(title, meta, status, date);
    list.appendChild(card);
  }

  // I load the signed-in candidate's status list and display a clear empty state when there are no applications.
  async function LoadApplications() {
    const result = await Surge.GetJson('/api/applications');
    loading.hidden = true;
    list.setAttribute('aria-busy', 'false');
    if (result.status !== 200 || !result.data) {
      Surge.ShowText(error, result.data && result.data.error ? result.data.error : 'Could not load your applications. Please try again.');
      return;
    }
    if (!result.data.applications.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'You have not applied for any vacancies yet. Browse open vacancies to get started.';
      list.appendChild(empty);
      return;
    }
    result.data.applications.forEach(AddApplication);
  }

  LoadApplications().catch(() => {
    loading.hidden = true;
    list.setAttribute('aria-busy', 'false');
    Surge.ShowText(error, 'Could not reach the server. Please refresh the page and try again.');
  });
}());
