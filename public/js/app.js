'use strict';

// Wires up the workspace page: it shows who is signed in and handles the Sign out button.
// It runs as soon as the page loads.
(function SetUpWorkspacePage() {
  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // One plain sentence per role describing what that role will do once the workspace is built.
  const RoleSummaries = {
    IT_ADMIN: 'You manage accounts and roles.',
    PROJECT_LEADER: 'You raise job requisitions for your team and follow each one until the role is filled.',
    HR_RECRUITER: 'You review job requisitions, open vacancies, shortlist candidates and run the hiring process.',
    INTERVIEWER: 'You use the question pack and score candidates against the rubric.',
    HIRING_MANAGER: 'You make the final hiring decision.',
    CANDIDATE: 'You apply for roles, track your status and receive the outcomes.',
    MANAGEMENT_VIEWER: 'You see time-to-hire and pipeline reports.',
  };

  // Asks the server who is signed in and fills the page with their name, role and a short description of
  // what their role does. If the server says nobody is signed in (for example the session expired), it
  // sends the person back to the sign-in page. I ask the server instead of trusting the browser, because
  // the server is the only place that knows the person's real, current role.
  async function ShowSignedInUser() {
    const response = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (response.status === 401) {
      window.location.replace('/');
      return;
    }
    const data = await response.json();
    document.getElementById('user-name').textContent = data.user.displayName;
    document.getElementById('user-role').textContent = data.user.roleLabel;
    document.getElementById('welcome').textContent = 'Welcome, ' + data.user.displayName;
    document.getElementById('role-summary').textContent = RoleSummaries[data.user.role] || '';
    document.getElementById('requests-link').hidden = !data.user.abilities.viewRequests;
    document.getElementById('job-roles-link').hidden = !data.user.abilities.manageJobRoles;
    document.getElementById('placeholder-text').textContent =
      "The workspace isn't built yet. For now, this page just confirms you're signed in with the " +
      data.user.roleLabel + ' role.';
  }

  // Signs the person out: tells the server to end the session, then returns to the sign-in page. The
  // redirect happens even if the request fails, so the person is never left looking at a page they can
  // no longer use.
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
