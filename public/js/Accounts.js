'use strict';

(function SetUpAccountsPage() {
  const Fields = ['firstName', 'lastName', 'role', 'jobRoleId', 'seniority'];
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  document.getElementById('last-login-heading').textContent = 'Last login (' + (timeZone || 'local time') + ')';
  const form = document.getElementById('user-form');
  const message = document.getElementById('message');
  const formError = document.getElementById('form-error');
  let editing = null;
  let choices = null;
  const searchBox = document.getElementById('account-search');
  const roleFilter = document.getElementById('role-filter');
  const statusFilter = document.getElementById('status-filter');
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  function FillSelect(id, pairs, optional) {
    const select = document.getElementById(id);
    select.replaceChildren(...(optional ? [new Option('None', '')] : []), ...pairs.map(([value, label]) => new Option(label, value)));
  }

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

  async function ShowOutcome(result) {
    const data = result.data || {};
    if (data.ok && !data.password) {
      message.hidden = true;
      Surge.ShowSuccessNotice(data.releasedInterviews > 0
        ? 'Saved. ' + data.releasedInterviews + ' upcoming interview seat(s) were released for HR to replace.' : 'Saved.');
      if (data.releaseFailed) message.hidden = false;
      if (data.releaseFailed) Surge.ShowText(document.getElementById('message-text'), 'The account was deactivated, but its interview seats could not be released. Tell HR to check this person\'s interviews.');
    } else {
      message.hidden = false;
      Surge.ShowText(document.getElementById('message-text'), !data.ok ? data.error || 'That did not work.'
        : 'Temporary password for ' + data.username + ', shown only once: ' + data.password);
    }
    await LoadStaffList();
  }

  function Confirm(question) {
    const dialog = document.getElementById('confirm');
    document.getElementById('confirm-text').textContent = question;
    dialog.returnValue = 'no';
    dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true }));
  }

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

  function AddText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function FormatLastLogin(lastLoginAt) {
    if (!lastLoginAt) return 'Never';
    const timestamp = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(lastLoginAt) ? lastLoginAt.replace(' ', 'T') + 'Z' : lastLoginAt;
    const date = new Date(timestamp);
    return Number.isNaN(date.getTime()) ? 'Unavailable'
      : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function BuildInitials(name) {
    const words = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    return (words[0].charAt(0) + (words.length > 1 ? words[words.length - 1].charAt(0) : '')).toUpperCase();
  }

  function BuildCard(user, roleLabels, seniorityLabels) {
    const card = document.createElement('li');
    card.className = user.isActive ? 'account-card' : 'account-card inactive';
    const head = AddText(card, 'div', '', 'account-head');
    AddText(head, 'span', BuildInitials(user.displayName), 'avatar-circle').setAttribute('aria-hidden', 'true');
    const identity = AddText(head, 'div', '', 'account-identity');
    AddText(identity, 'h2', user.displayName);
    AddText(identity, 'p', roleLabels.get(user.role), 'hint');
    AddText(head, 'span', user.isActive ? 'Active' : 'Deactivated', user.isActive ? 'badge badge-approved' : 'badge badge-submitted');
    const details = AddText(card, 'dl', '', 'account-details');
    [
      ['Email', user.email || 'None'],
      ['Job role', user.jobRole || 'None'],
      ['Seniority', seniorityLabels.get(user.seniority) || 'None'],
      [document.getElementById('last-login-heading').textContent, FormatLastLogin(user.lastLoginAt)],
    ].forEach(([term, value]) => {
      const pair = AddText(details, 'div', '');
      AddText(pair, 'dt', term);
      const detail = AddText(pair, 'dd', value);
      const atSign = term === 'Email' ? value.indexOf('@') : -1;
      if (atSign > 0) detail.replaceChildren(value.slice(0, atSign), document.createElement('wbr'), value.slice(atSign));
    });
    const url = '/api/users/' + encodeURIComponent(user.username);
    const actions = AddText(card, 'div', '', 'actions');
    actions.append(
      CreateButton('Edit', null, async () => OpenForm(user)),
      CreateButton('Reset password', 'Reset the password for ' + user.displayName + '?', async () => ShowOutcome(await Surge.PostJson(url + '/reset-password'))),
      CreateButton(user.isActive ? 'Deactivate' : 'Reactivate', (user.isActive ? 'Deactivate ' : 'Reactivate ') + user.displayName + '?', async () => ShowOutcome(await Surge.PostJson(url + '/active', { isActive: !user.isActive })))
    );
    return card;
  }

  function RenderCards() {
    const roleLabels = new Map(choices.roles);
    const seniorityLabels = new Map(choices.seniorities);
    const wanted = searchBox.value.trim().toLowerCase();
    const matching = choices.users.filter((user) =>
      [user.displayName, user.username, user.email || ''].some((text) => text.toLowerCase().includes(wanted))
      && (!roleFilter.value || user.role === roleFilter.value)
      && (!statusFilter.value || Boolean(user.isActive) === (statusFilter.value === 'active')));
    document.getElementById('rows').replaceChildren(...matching.map((user) => BuildCard(user, roleLabels, seniorityLabels)));
    document.getElementById('no-matches').hidden = matching.length > 0;
  }

  async function LoadStaffList() {
    const result = await Surge.GetJson('/api/users');
    if (result.status !== 200 || !result.data) {
      const failure = new Error('The staff list could not be loaded.');
      failure.status = result.status;
      throw failure;
    }
    choices = result.data;
    RenderCards();
  }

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
  document.getElementById('new-user').addEventListener('click', () => OpenForm(null));
  document.getElementById('dismiss').addEventListener('click', () => { message.hidden = true; });
  document.getElementById('cancel').addEventListener('click', () => { form.hidden = true; });

  searchBox.addEventListener('input', RenderCards);
  roleFilter.addEventListener('change', RenderCards);
  statusFilter.addEventListener('change', RenderCards);

  async function StartAccountsPage() {
    try {
      await LoadStaffList();
    } catch (error) {
      message.hidden = false;
      Surge.ShowRetryableError(document.getElementById('message-text'), error && error.status
        ? "We couldn't load the accounts."
        : "We couldn't reach the server.", !error || !error.status || Surge.IsRetryableStatus(error.status) ? RetryStartAccountsPage : null);
      return;
    }
    message.hidden = true;
    FillSelect('role', choices.roles);
    roleFilter.append(...choices.roles.map(([value, label]) => new Option(label, value)));
    FillSelect('jobRoleId', choices.jobRoles, true);
    FillSelect('seniority', choices.seniorities, true);
  }

  async function RetryStartAccountsPage() {
    try {
      await StartAccountsPage();
    } catch (error) {
      message.hidden = false;
    }
  }

  StartAccountsPage();
})();
