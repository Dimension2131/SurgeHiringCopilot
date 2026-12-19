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
      document.getElementById('resend-verification').addEventListener('click', async () => {
        const sent = await Surge.PostJson('/api/auth/resend-verification', {});
        Surge.ShowText(document.getElementById('verification-message'), sent.data.message || 'Please try again later.');
      });
    }
    if (data.user.role === 'CANDIDATE') {
      document.getElementById('candidate-actions').hidden = false;
    } else if (data.user.abilities.viewRequests) {
      await ShowOverview();
      if (data.user.role === 'HR_RECRUITER') await ShowWaitingDraftCount();
    } else if (data.user.abilities.manageAccounts) {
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
      const figure = CreateElement('strong', '', '');
      Surge.CountUp(figure, total);
      item.append(figure, CreateElement('span', '', label));
      document.getElementById('account-counts').appendChild(item);
    });
  }

  // I show HR how many outcome drafts are ready to send, linked to the page that sends them.
  async function ShowWaitingDraftCount() {
    const result = await Surge.GetJson('/api/outcome-messages');
    if (result.status !== 200) return;
    const link = CreateElement('a', '', 'Outcome drafts waiting to send');
    link.href = '/outcomes';
    const item = CreateElement('li', '', '');
    const figure = CreateElement('strong', '', '');
    Surge.CountUp(figure, result.data.messages.filter((message) => message.canSend).length);
    item.append(figure, link);
    document.getElementById('account-counts').appendChild(item);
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
      const figure = CreateElement('strong', '', '');
      Surge.CountUp(figure, total);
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
  ShowSignedInUser().catch(() => {
    document.getElementById('welcome').textContent = "We couldn't load your account details. Please refresh the page.";
  });
})();
