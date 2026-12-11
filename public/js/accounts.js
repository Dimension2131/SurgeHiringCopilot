'use strict';

// I run the staff accounts page: list, create, edit, reset password and deactivate.
(function SetUpAccountsPage() {
  const Fields = ['firstName', 'lastName', 'role', 'jobRoleId', 'seniority'];
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  document.getElementById('last-login-heading').textContent = 'Last login (' + (timeZone || 'local time') + ')';
  const form = document.getElementById('user-form');
  const message = document.getElementById('message');
  const formError = document.getElementById('form-error');
  let editing = null;
  let choices = null;
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I add options to a drop-down, with an empty first choice where the field is optional.
  function FillSelect(id, pairs, optional) {
    const select = document.getElementById(id);
    select.replaceChildren(...(optional ? [new Option('None', '')] : []), ...pairs.map(([value, label]) => new Option(label, value)));
  }

  // I open the form, either empty or filled with the person being edited.
  function OpenForm(user) {
    editing = user;
    form.reset();
    Surge.HideText(formError);
    if (user) {
      Fields.forEach((name) => { document.getElementById(name).value = user[name] || ''; });
    }
    document.getElementById('form-title').textContent = user ? 'Edit ' + user.username : 'New account';
    form.hidden = false;
    document.getElementById('firstName').focus();
  }

  // I show the server's answer, including a temporary password, which is only shown this once.
  async function ShowOutcome(result) {
    const data = result.data || {};
    message.hidden = false;
    Surge.ShowText(document.getElementById('message-text'), !data.ok ? data.error || 'That did not work.'
      : data.password ? 'Temporary password for ' + data.username + ', shown only once: ' + data.password : 'Saved.');
    await LoadStaffList();
  }

  // I ask in a pop-up, so the table never changes size while someone is deciding.
  function Confirm(question) {
    const dialog = document.getElementById('confirm');
    document.getElementById('confirm-text').textContent = question;
    dialog.returnValue = 'no';
    dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true }));
  }

  // I make a row button. Risky actions are confirmed first.
  function CreateButton(label, question, work) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ghost small';
    button.textContent = label;
    button.addEventListener('click', async () => {
      if (!question || await Confirm(question)) {
        await Surge.RunWithButtonDisabled(button, work);
      }
    });
    return button;
  }

  // I load the staff list and rebuild the table.
  async function LoadStaffList() {
    const result = await Surge.GetJson('/api/users');
    choices = result.data;
    const roleLabels = new Map(choices.roles);
    const seniorityLabels = new Map(choices.seniorities);
    document.getElementById('rows').replaceChildren(...choices.users.map((user) => {
      const row = document.createElement('tr');
      [user.displayName, user.email || '', roleLabels.get(user.role), user.jobRole || 'None', seniorityLabels.get(user.seniority) || 'None', user.isActive ? 'Active' : 'Deactivated'].forEach((text) => {
        row.insertCell().textContent = text;
      });
      // I interpret legacy SQLite timestamps as UTC too, and display them in the administrator's local timezone.
      const lastLogin = row.insertCell();
      if (user.lastLoginAt) {
        const timestamp = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(user.lastLoginAt)
          ? user.lastLoginAt.replace(' ', 'T') + 'Z' : user.lastLoginAt;
        const date = new Date(timestamp);
        lastLogin.textContent = Number.isNaN(date.getTime()) ? 'Unavailable'
          : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
      } else {
        lastLogin.textContent = 'Never';
      }
      const url = '/api/users/' + encodeURIComponent(user.username);
      const actions = document.createElement('div');
      actions.className = 'actions';
      row.insertCell().append(actions);
      actions.append(
        CreateButton('Edit', null, async () => OpenForm(user)),
        CreateButton('Reset password', 'Reset the password for ' + user.displayName + '?', async () => ShowOutcome(await Surge.PostJson(url + '/reset-password'))),
        CreateButton(user.isActive ? 'Deactivate' : 'Reactivate', (user.isActive ? 'Deactivate ' : 'Reactivate ') + user.displayName + '?', async () => ShowOutcome(await Surge.PostJson(url + '/active', { isActive: !user.isActive })))
      );
      return row;
    }));
  }

  // I send the form. A new account is created with POST and an edit uses PATCH. On success I close the form and
  // show the outcome; otherwise the server's messages appear above the form.
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    Surge.RunWithButtonDisabled(event.submitter, async () => {
      const body = Object.fromEntries(Fields.map((name) => [name, document.getElementById(name).value]));
      const result = editing
        ? await Surge.SendJson('PATCH', '/api/users/' + encodeURIComponent(editing.username), body)
        : await Surge.PostJson('/api/users', body);
      if (result.data && result.data.ok) {
        form.hidden = true;
        await ShowOutcome(result);
      } else {
        const data = result.data || {};
        Surge.ShowText(formError, Object.values(data.fields || {}).join(' ') || data.error || 'That did not work.');
      }
    });
  });
  // I connect the buttons around the table: new account, dismiss the message and cancel the form.
  document.getElementById('new-user').addEventListener('click', () => OpenForm(null));
  document.getElementById('dismiss').addEventListener('click', () => { message.hidden = true; });
  document.getElementById('cancel').addEventListener('click', () => { form.hidden = true; });

  // I load the list first, then fill the drop-downs from the choices the server sent.
  LoadStaffList().then(() => {
    FillSelect('role', choices.roles);
    FillSelect('jobRoleId', choices.jobRoles, true);
    FillSelect('seniority', choices.seniorities, true);
  }).catch(() => {
    message.hidden = false;
    Surge.ShowText(document.getElementById('message-text'), "We couldn't load the accounts. Please refresh.");
  });
})();
