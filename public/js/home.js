'use strict';

// I run the home page: who is signed in, the counts for their role, and the Sign out button.
(function SetUpHomePage() {
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I keep one sentence for each role about what that person does here.
  const RoleSummaries = {
    IT_ADMIN: 'You manage staff accounts and access.',
    PROJECT_LEADER: 'You raise job requisitions for your team and follow each one until the role is filled.',
    HR_RECRUITER: 'You review job requisitions, open vacancies, shortlist candidates and run the hiring process.',
    EMPLOYEE: 'You interview candidates when you are matched, and score them against the rubric.',
    CANDIDATE: 'You apply for roles, track your status and receive the outcomes.',
    MANAGEMENT_VIEWER: 'You see time-to-hire and pipeline reports.',
  };

  // I ask the server who is signed in and fill the page with their name, role and a short description of what
  // their role does, then show the overview that fits what they can do. If the server says nobody is signed in
  // (for example the session expired), I send the person back to the sign-in page. I ask the server instead of
  // trusting the browser, because the server is the only place that knows the person's real, current role.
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

  // Makes one element with a class and some text. I only ever set textContent, so nothing is run as code.
  function CreateElement(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }

  // I build the "Needs your attention" list for staff. Each row comes from an endpoint another page already uses, links to
  // the view where the work is done, and is left out when its count is zero. A source that cannot be read is reported
  // once, with a Retry button, instead of being counted as zero.
  async function ShowAttention(user) {
    const section = document.getElementById('attention');
    const list = document.getElementById('attention-list');
    const errorLine = document.getElementById('attention-error');
    const empty = document.getElementById('attention-empty');
    const sources = [];
    // Same visibility rules as the side menu, so a row only appears for a page this person can open.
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
    // Keep the rows in the order the sources are listed, not the order the answers arrived.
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

  // I pick the one next action to offer when nothing is waiting, by role.
  function NextActionFor(user) {
    if (user.abilities.viewScreening) return { href: '/screening', label: 'Open screening' };
    if (user.abilities.createRequests) return { href: '/requests', label: 'Raise a job requisition' };
    if (user.abilities.respondToInterviews) return { href: '/interviews', label: 'Open interviews' };
    if (user.abilities.viewRequests) return { href: '/requests', label: 'View job requisitions' };
    return null;
  }

  // I show the IT administrator how many staff accounts are in each state.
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

  // I fill the home page with a count for each status in use and the five most recently updated requisitions.
  // The server already limits the list to what this person may see.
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

  // I sign the person out: I tell the server to end the session, then return to the sign-in page. The
  // redirect happens even if the request fails, so the person is never left looking at a page they can no
  // longer use.
  async function SignOut() {
    try {
      await Surge.PostJson('/api/auth/logout', {});
    } finally {
      window.location.replace('/');
    }
  }

  document.getElementById('signout').addEventListener('click', SignOut);
  // I load the page, and again when Retry is pressed. A failure keeps the welcome line and shows a Retry band.
  function LoadHome() {
    return ShowSignedInUser().catch(() => {
      const welcome = document.getElementById('welcome');
      if (welcome.textContent === 'Just a moment') welcome.textContent = 'Welcome';
      Surge.ShowRetryableError(document.getElementById('home-error'), "We couldn't load your account details.", LoadHome);
    });
  }
  LoadHome();
})();
