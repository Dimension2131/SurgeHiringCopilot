'use strict';

// Wires up the Job roles page, where HR or an IT administrator adds new job roles and hides or shows
// existing ones. It runs as soon as the page loads.
(function SetUpJobRolesPage() {
  const pageError = document.getElementById('page-error');
  const form = document.getElementById('job-role-form');
  const nameInput = document.getElementById('name');
  const nameError = document.getElementById('name-error');
  const addButton = document.getElementById('add-button');

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // Creates an element with a CSS class and some text. Text goes in with textContent (never innerHTML), so
  // anything a person typed is shown as plain text and can never run as code.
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

  // Asks the server who is signed in and fills in the name and role in the top bar. If nobody is signed in the
  // person goes back to the sign-in page. Returns false in that case so the page stops loading.
  async function LoadSignedInUser() {
    const result = await Surge.GetJson('/api/auth/me');
    if (result.status === 401) {
      window.location.replace('/');
      return false;
    }
    document.getElementById('user-name').textContent = result.data.user.displayName;
    document.getElementById('user-role').textContent = result.data.user.roleLabel;
    return true;
  }

  // Loads every job role (including hidden ones) and shows them in the table. If the server says this person
  // may not manage job roles, they are sent back to their workspace.
  async function LoadJobRoleList() {
    Surge.HideText(pageError);
    const result = await Surge.GetJson('/api/job-roles/manage');
    if (result.status === 403) {
      window.location.replace('/no-access');
      return;
    }
    if (result.status !== 200) {
      Surge.ShowText(pageError, "We couldn't load the job roles. Please refresh the page.");
      return;
    }
    RenderJobRoleList(result.data.jobRoles);
  }

  // Fills the table with one row per job role: its name, whether it is shown in the form (written in words, not
  // just colour), and a button to hide or show it.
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

  // Hides a job role that is shown, or shows one that is hidden, then reloads the list. Hiding only removes it
  // from the dropdown for new requests; requests that already use it are not affected.
  async function ToggleJobRole(jobRole) {
    const result = await Surge.PostJson('/api/job-roles/' + jobRole.id + '/active', { isActive: !jobRole.isActive });
    if (result.status === 200) {
      await LoadJobRoleList();
    } else {
      Surge.ShowText(pageError, (result.data && result.data.error) || 'Something went wrong. Please try again.');
    }
  }

  // Runs when the add form is submitted: sends the new name to the server and either clears the box and shows
  // the updated list, or shows what is wrong (like a name that already exists) under the box.
  async function SubmitNewJobRole(event) {
    event.preventDefault();
    Surge.HideText(nameError);
    nameInput.removeAttribute('aria-invalid');
    addButton.disabled = true;
    try {
      const result = await Surge.PostJson('/api/job-roles', { name: nameInput.value });
      if (result.status === 201) {
        nameInput.value = '';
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

  // Signs the person out and returns to the sign-in page, even if the request itself fails.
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
    .catch(() => Surge.ShowText(pageError, 'Something went wrong loading this page. Please refresh.'));
})();
