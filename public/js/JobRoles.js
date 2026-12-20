'use strict';

// I run the Job roles page here, where HR adds job roles and hides or shows them.
(function SetUpJobRolesPage() {
  const pageError = document.getElementById('page-error');
  const form = document.getElementById('job-role-form');
  const nameInput = document.getElementById('name');
  const nameError = document.getElementById('name-error');
  const addButton = document.getElementById('add-button');

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I build elements with textContent, so anything a person typed is shown as text and never run as code.
  function CreateElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (text !== undefined && text !== null) {
      element.textContent = text;
    }
    return element;
  }

  // I put the name and role in the top bar. If nobody is signed in I go to the sign-in page and return false.
  async function LoadSignedInUser() {
    const result = await Surge.GetCurrentUser();
    if (result.status === 401) {
      Surge.GoToSignIn();
      return false;
    }
    document.getElementById('user-name').textContent = result.data.user.displayName;
    document.getElementById('user-role').textContent = result.data.user.roleLabel;
    return true;
  }

  // I load all job roles, hidden ones too. If this person may not manage them, I send them home.
  async function LoadJobRoleList() {
    Surge.HideText(pageError);
    const result = await Surge.GetJson('/api/job-roles/manage');
    if (result.status === 403) {
      window.location.replace('/no-access');
      return;
    }
    if (result.status !== 200) {
      Surge.ShowRetryableError(pageError, "We couldn't load the job roles.", Surge.IsRetryableStatus(result.status) ? RetryLoadJobRoleList : null);
      return;
    }
    RenderJobRoleList(result.data.jobRoles);
  }

  // I draw one row per job role. I write the status in words so it does not depend on colour.
  function RenderJobRoleList(jobRoles) {
    const rows = document.getElementById('job-role-rows');
    rows.replaceChildren();
    jobRoles.forEach((jobRole) => {
      const row = document.createElement('tr');
      row.appendChild(CreateElement('td', '', jobRole.name));

      const statusCell = document.createElement('td');
      statusCell.appendChild(CreateElement('span', jobRole.isActive ? 'badge badge-approved' : 'badge badge-submitted', jobRole.isActive ? 'Shown' : 'Hidden'));
      row.appendChild(statusCell);

      const actionCell = document.createElement('td');
      const button = CreateElement('button', 'ghost small', jobRole.isActive ? 'Hide' : 'Show again');
      button.type = 'button';
      button.addEventListener('click', () => Surge.RunWithButtonDisabled(button, () => ToggleJobRole(jobRole)));
      actionCell.appendChild(button);
      row.appendChild(actionCell);
      rows.appendChild(row);
    });
  }

  // I hide or show a job role. Requisitions that already use it keep it.
  async function ToggleJobRole(jobRole) {
    const result = await Surge.PostJson('/api/job-roles/' + jobRole.id + '/active', { isActive: !jobRole.isActive });
    if (result.status === 200) {
      Surge.ShowSuccessNotice(jobRole.isActive ? 'Job role hidden.' : 'Job role shown again.');
      await LoadJobRoleList();
    } else {
      Surge.ShowText(pageError, (result.data && result.data.error) || 'Something went wrong. Please try again.');
    }
  }

  // I send the new name, then refresh the list or show what is wrong under the box.
  async function SubmitNewJobRole(event) {
    event.preventDefault();
    Surge.HideText(nameError);
    nameInput.removeAttribute('aria-invalid');
    addButton.disabled = true;
    try {
      const result = await Surge.PostJson('/api/job-roles', { name: nameInput.value });
      if (result.status === 201) {
        nameInput.value = '';
        Surge.ShowSuccessNotice('Job role added.');
        await LoadJobRoleList();
      } else {
        Surge.ShowText(nameError, (result.data && result.data.fields && result.data.fields.name) || (result.data && result.data.error) || 'Something went wrong. Please try again.');
        nameInput.setAttribute('aria-invalid', 'true');
        nameInput.focus();
      }
    } catch (error) {
      Surge.ShowText(nameError, "We couldn't reach the server. Please check your connection and try again.");
    } finally {
      addButton.disabled = false;
    }
  }

  // I run the load again from the Retry button. A second failure draws its own message, so I never throw.
  async function RetryLoadJobRoleList() {
    try {
      await LoadJobRoleList();
    } catch (error) {
      Surge.ShowRetryableError(pageError, "We couldn't reach the server.", RetryLoadJobRoleList);
    }
  }

  // I sign out and go to the sign-in page even if the call fails.
  async function SignOut() {
    try {
      await Surge.PostJson('/api/auth/logout', {});
    } finally {
      window.location.replace('/');
    }
  }

  form.addEventListener('submit', SubmitNewJobRole);
  document.getElementById('signout').addEventListener('click', SignOut);
  LoadSignedInUser()
    .then((signedIn) => (signedIn ? LoadJobRoleList() : null))
    .catch(() => Surge.ShowRetryableError(pageError, "We couldn't reach the server.", RetryLoadJobRoleList));
})();
