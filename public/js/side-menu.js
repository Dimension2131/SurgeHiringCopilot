'use strict';

// I build one role-aware navigation menu for each page that uses the signed-in workspace shell, so people can always return
// to their workspace and move between the tasks their role is allowed to use.
(async function SetUpSideMenu() {
  const main = document.querySelector('main');
  if (!main) return;
  if (!main.id) main.id = 'main-content';
  main.tabIndex = -1;

  // I add a keyboard-first shortcut on both public and signed-in careers pages.
  const skipLink = document.createElement('a');
  skipLink.className = 'skip-link';
  skipLink.href = '#main-content';
  skipLink.textContent = 'Skip to main content';
  document.body.insertBefore(skipLink, document.body.firstChild);

  const result = await Surge.GetCurrentUser();
  if (result.status !== 200 || !result.data || !result.data.user) return;

  const user = result.data.user;
  // I fill the shared identity area on every page, including Profile, where no page-specific script owns it.
  const userName = document.getElementById('user-name');
  const userRole = document.getElementById('user-role');
  if (userName) userName.textContent = user.displayName;
  if (userRole) userRole.textContent = user.roleLabel;
  const isCandidate = user.role === 'CANDIDATE';
  // I keep the candidate journey separate from staff tools, while the server remains responsible for access.
  const entries = isCandidate ? [
    { href: '/app', label: 'Workspace' },
    { href: '/vacancies', label: 'Browse vacancies' },
    { href: '/applications', label: 'My applications' },
    { href: '/profile', label: 'Profile' },
  ] : [
    { href: '/app', label: 'Home', show: true },
    { href: '/requests', label: 'Job requisitions', show: user.abilities.viewRequests },
    { href: '/job-roles', label: 'Job roles', show: user.abilities.manageJobRoles },
    { href: '/accounts', label: 'Accounts', show: user.abilities.manageAccounts },
    { href: '/profile', label: 'Profile', show: true },
  ].filter((entry) => entry.show);

  const menu = document.createElement('nav');
  menu.className = 'sidebar';
  menu.setAttribute('aria-label', 'Main navigation');
  const caption = document.createElement('p');
  caption.className = 'sidebar-caption';
  caption.textContent = isCandidate ? 'Your account' : 'Workspace';
  menu.appendChild(caption);
  const list = document.createElement('div');
  list.className = 'sidebar-items';
  entries.forEach((entry) => {
    const link = document.createElement('a');
    link.className = 'sidebar-link';
    link.href = entry.href;
    link.textContent = entry.label;
    // I expose the current location to assistive technology as well as showing it visually.
    if (window.location.pathname === entry.href) link.setAttribute('aria-current', 'page');
    list.appendChild(link);
  });
  menu.appendChild(list);
  main.before(menu);

  // I switch the public careers header to the signed-in account header when the candidate opens a public vacancy.
  const shellUser = document.getElementById('shell-user');
  if (shellUser) {
    shellUser.hidden = false;
    const publicNavigation = document.getElementById('public-career-nav');
    if (publicNavigation) publicNavigation.hidden = true;
    const productName = document.getElementById('product-name');
    if (productName) productName.textContent = 'Hiring Copilot';
  }

  // I support the pages whose own scripts do not already own the sign-out action.
  const signOut = document.getElementById('shell-signout');
  if (signOut) {
    signOut.addEventListener('click', async () => {
      signOut.disabled = true;
      try {
        await Surge.PostJson('/api/auth/logout', {});
      } finally {
        window.location.replace('/');
      }
    });
  }
  if (document.body.classList.contains('careers-page')) document.body.classList.add('app-page');
  document.body.classList.add('signed-in-shell');
})().catch(() => {});
