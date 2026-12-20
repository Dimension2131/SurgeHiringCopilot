'use strict';

(function SetUpHomePage() {
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  const RoleSummaries = {
    IT_ADMIN: 'You manage staff accounts and access.',
    PROJECT_LEADER: 'You raise job requisitions for your team and follow each one until the role is filled.',
    HR_RECRUITER: 'You review job requisitions, open vacancies, shortlist candidates and run the hiring process.',
    EMPLOYEE: 'You interview candidates when you are matched, and score them against the rubric.',
    CANDIDATE: 'You apply for roles, track your status and receive the outcomes.',
    MANAGEMENT_VIEWER: 'You see time-to-hire and pipeline reports.',
  };

  async function ShowSignedInUser() {
    ['account-counts', 'status-counts', 'recent-rows', 'attention-list'].forEach((id) => document.getElementById(id).replaceChildren());
    const identity = await Surge.GetCurrentUser();
    if (identity.status === 401) {
      Surge.GoToSignIn();
      return;
    }
    const data = identity.data;
    document.getElementById('user-name').textContent = data.user.displayName;
    document.getElementById('user-role').textContent = data.user.roleLabel;
    document.getElementById('welcome').textContent = 'Welcome, ' + data.user.displayName;
    document.getElementById('role-summary').textContent = RoleSummaries[data.user.role] || '';
    if (data.user.role === 'CANDIDATE' && !data.user.emailVerified) {
      const panel = document.getElementById('verification-panel');
      panel.hidden = false;
      panel.dataset.bound = panel.dataset.bound || '';
      if (!panel.dataset.bound) document.getElementById('resend-verification').addEventListener('click', async () => {
        const sent = await Surge.PostJson('/api/auth/resend-verification', {});
        Surge.ShowText(document.getElementById('verification-message'), sent.data.message || 'Please try again later.');
      });
      panel.dataset.bound = 'yes';
    }
    if (data.user.role === 'CANDIDATE') {
      document.getElementById('candidate-actions').hidden = false;
    } else if (data.user.abilities.viewRequests) {
      await ShowAttention(data.user);
      await ShowOverview();
    } else if (data.user.abilities.manageAccounts) {
      await ShowAttention(data.user);
      await ShowAccountCounts();
    } else {
      document.getElementById('nothing-yet').hidden = false;
    }
  }

  function CreateElement(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }

  async function ShowAttention(user) {
    const section = document.getElementById('attention');
    const list = document.getElementById('attention-list');
    const errorLine = document.getElementById('attention-error');
    const empty = document.getElementById('attention-empty');
    const sources = [];
    if (user.role === 'PROJECT_LEADER') {
      sources.push({ url: '/api/rejections/pending', href: '/rejections', Count: (data) => data.applications.length,
        Label: (count) => (count === 1 ? 'Rejection waiting for your decision' : 'Rejections waiting for your decision') });
    }
    if (user.abilities.respondToInterviews && !user.abilities.bookInterviews) {
      sources.push({ url: '/api/interviews/mine', href: '/interviews', Count: (data) => data.bookings.filter((booking) => booking.status === 'PENDING').length,
        Label: (count) => (count === 1 ? 'Interview invitation to answer' : 'Interview invitations to answer') });
    }
    if (user.abilities.viewScreening) {
      sources.push({ url: '/api/screening/assessment-queue', href: '/screening', Count: (data) => Number(data.queue.failed) || 0,
        Label: (count) => (count === 1 ? 'Failed assessment to look at' : 'Failed assessments to look at') });
    }
    if (user.role === 'HR_RECRUITER') {
      sources.push({ url: '/api/outcome-messages', href: '/outcomes', Count: (data) => data.messages.filter((message) => message.canSend).length,
        Label: (count) => (count === 1 ? 'Outcome draft waiting to send' : 'Outcome drafts waiting to send') });
    }
    const rows = [];
    let couldNotRead = false;
    await Promise.all(sources.map(async (source) => {
      try {
        const result = await Surge.GetJson(source.url);
        if (result.status !== 200 || !result.data) { couldNotRead = true; return; }
        const count = source.Count(result.data);
        if (count > 0) rows.push({ count, href: source.href, label: source.Label(count) });
      } catch (error) {
        couldNotRead = true;
      }
    }));
    list.replaceChildren();
    rows.forEach((row) => {
      const item = CreateElement('li', 'attention-row', '');
      const link = CreateElement('a', 'attention-link', '');
      link.href = row.href;
      link.append(CreateElement('span', 'attention-count', String(row.count)));
      link.append(CreateElement('span', 'attention-label', row.label));
      link.append(CreateElement('span', 'attention-go', 'Open'));
      item.appendChild(link);
      list.appendChild(item);
    });
    if (couldNotRead) {
      Surge.ShowRetryableError(errorLine, 'Some items could not be checked, so this list may be incomplete.', async () => { await ShowAttention(user); });
    } else {
      errorLine.hidden = true;
      errorLine.textContent = '';
    }
    const caughtUp = rows.length === 0 && !couldNotRead;
    empty.hidden = !caughtUp;
    if (caughtUp) {
      const next = NextActionFor(user);
      const nextLink = document.getElementById('attention-next');
      nextLink.hidden = !next;
      if (next) { nextLink.href = next.href; nextLink.textContent = next.label; }
    }
    section.hidden = false;
  }

  function NextActionFor(user) {
    if (user.abilities.viewScreening) return { href: '/screening', label: 'Open screening' };
    if (user.abilities.createRequests) return { href: '/requests', label: 'Raise a job requisition' };
    if (user.abilities.respondToInterviews) return { href: '/interviews', label: 'Open interviews' };
    if (user.abilities.viewRequests) return { href: '/requests', label: 'View job requisitions' };
    return null;
  }

  async function ShowAccountCounts() {
    const users = (await Surge.GetJson('/api/users')).data.users;
    const totals = [
      ['Active accounts', users.filter((user) => user.isActive).length],
      ['Deactivated', users.filter((user) => !user.isActive).length],
      ['Waiting to change password', users.filter((user) => user.isActive && user.mustChangePassword).length],
    ];
    totals.forEach(([label, total]) => {
      const item = CreateElement('li', '', '');
      const figure = CreateElement('strong', '', String(total));
      item.append(figure, CreateElement('span', '', label));
      document.getElementById('account-counts').appendChild(item);
    });
  }

  async function ShowOverview() {
    const result = await Surge.GetJson('/api/requests');
    if (result.status !== 200) {
      throw new Error('Could not load requisitions');
    }
    const requests = result.data.requests;
    const totals = new Map();
    requests.forEach((request) => totals.set(request.statusLabel, (totals.get(request.statusLabel) || 0) + 1));
    totals.forEach((total, label) => {
      const item = CreateElement('li', '', '');
      const figure = CreateElement('strong', '', String(total));
      item.append(figure, CreateElement('span', '', label));
      document.getElementById('status-counts').appendChild(item);
    });

    const newestFirst = requests.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    newestFirst.slice(0, 5).forEach((request) => {
      const row = document.createElement('tr');
      const titleCell = document.createElement('td');
      const link = CreateElement('a', '', request.jobTitle);
      link.href = '/requests#' + request.id;
      titleCell.appendChild(link);
      const statusCell = document.createElement('td');
      const badgeClass = 'badge badge-' + request.status.toLowerCase().replace(/_/g, '-');
      statusCell.appendChild(CreateElement('span', badgeClass, request.statusLabel));
      row.append(titleCell, statusCell);
      document.getElementById('recent-rows').appendChild(row);
    });
    document.getElementById('recent-empty').hidden = requests.length > 0;
    document.getElementById('overview').hidden = false;
  }

  async function SignOut() {
    try {
      await Surge.PostJson('/api/auth/logout', {});
    } finally {
      window.location.replace('/');
    }
  }

  document.getElementById('signout').addEventListener('click', SignOut);
  function LoadHome() {
    return ShowSignedInUser().catch(() => {
      const welcome = document.getElementById('welcome');
      if (welcome.textContent === 'Just a moment') welcome.textContent = 'Welcome';
      Surge.ShowRetryableError(document.getElementById('home-error'), "We couldn't load your account details.", LoadHome);
    });
  }
  LoadHome();
})();
