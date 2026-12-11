'use strict';

// I build the side menu here, once, so every signed-in page gets the same one and I never have to
// keep copies of it in several HTML files.
(async function SetUpSideMenu() {
  const result = await Surge.GetJson('/api/auth/me');
  if (result.status !== 200) {
    return;
  }
  const abilities = result.data.user.abilities;
  // I give each entry where it goes and whether this person may see it. The server still checks access itself.
  const entries = [
    { href: '/app', label: 'Home', show: true },
    { href: '/requests', label: 'Job requisitions', show: abilities.viewRequests },
    { href: '/job-roles', label: 'Job roles', show: abilities.manageJobRoles },
    { href: '/accounts', label: 'Accounts', show: abilities.manageAccounts },
    { href: '/profile', label: 'Profile', show: true },
  ];

  const menu = document.createElement('nav');
  menu.className = 'sidebar';
  menu.setAttribute('aria-label', 'Main');
  entries.filter((entry) => entry.show).forEach((entry) => {
    const link = document.createElement('a');
    link.href = entry.href;
    link.textContent = entry.label;
    // I mark the page we are on, both for the red bar and for screen readers.
    if (window.location.pathname === entry.href) {
      link.setAttribute('aria-current', 'page');
    }
    menu.appendChild(link);
  });
  document.querySelector('main').before(menu);

  // I fill in the name, role and sign-out button for pages that have no script of their own for the header.
  const signOut = document.getElementById('shell-signout');
  if (signOut) {
    document.getElementById('user-name').textContent = result.data.user.displayName;
    document.getElementById('user-role').textContent = result.data.user.roleLabel;
    signOut.addEventListener('click', () => Surge.PostJson('/api/auth/logout').finally(() => window.location.replace('/')));
  }
})().catch(() => {});
