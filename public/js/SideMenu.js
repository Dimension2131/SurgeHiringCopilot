'use strict';

// I build one role-aware navigation menu for each page that uses the signed-in workspace shell, so people can always return
// to their workspace and move between the tasks their role is allowed to use. I also turn the top bar's name, role and
// Sign out button into the avatar menu that every signed-in person sees at the top right.
const SvgNamespace = 'http://www.w3.org/2000/svg';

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
  // A signed-in person gets the avatar menu's theme button, so I remove the one in the public header, and the Home crumb
  // and the brand go to their workspace.
  const publicThemeButton = document.querySelector('#public-career-nav #theme-toggle');
  if (publicThemeButton) publicThemeButton.remove();
  const homeCrumb = document.getElementById('crumb-home');
  if (homeCrumb) homeCrumb.setAttribute('href', '/app');
  // I fill the shared identity area on every page, including Profile, where no page-specific script owns it.
  const userName = document.getElementById('user-name');
  const userRole = document.getElementById('user-role');
  if (userName) userName.textContent = user.displayName;
  if (userRole) userRole.textContent = user.roleLabel;
  const isCandidate = user.role === 'CANDIDATE';
  // I keep the candidate journey separate from staff tools, while the server remains responsible for access.
  // Profile is not listed here: it lives in the avatar menu for every role.
  const entries = isCandidate ? [
    { href: '/app', label: 'Workspace', short: 'Home', icon: 'home' },
    { href: '/vacancies', label: 'Browse vacancies', short: 'Vacancies', icon: 'search' },
    { href: '/applications', label: 'My applications', short: 'Applications', icon: 'document' },
  ] : [
    { href: '/app', label: 'Home', icon: 'home', show: true },
    { href: '/requests', label: 'Job requisitions', short: 'Requisitions', icon: 'document', show: user.abilities.viewRequests },
    { href: '/screening', label: 'Screening', icon: 'search', show: user.abilities.viewScreening },
    { href: '/outcomes', label: 'Outcome messages', short: 'Outcomes', icon: 'mail', show: user.abilities.viewScreening },
    { href: '/interviews', label: 'Interviews', icon: 'calendar', show: user.abilities.bookInterviews || user.abilities.respondToInterviews },
    { href: '/availability', label: 'My availability', short: 'Availability', icon: 'clock', show: user.abilities.manageOwnAvailability },
    { href: '/rejections', label: 'Rejection approvals', short: 'Rejections', icon: 'reject', show: user.role === 'PROJECT_LEADER' },
    { href: '/job-roles', label: 'Job roles', icon: 'briefcase', show: user.abilities.manageJobRoles },
    { href: '/accounts', label: 'Accounts', icon: 'users', show: user.abilities.manageAccounts },
    { href: '/holidays', label: 'Holidays', icon: 'sun', show: user.abilities.manageHolidays },
  ].filter((entry) => entry.show);

  // I draw simple line icons from these paths (24 by 24 grid) so the menu needs no image files.
  const IconStrokeWidth = '1.8';
  const IconPaths = {
    home: ['M3 10.5 12 3l9 7.5', 'M5 9.5V19a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9.5', 'M10 21v-6h4v6'],
    document: ['M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M14 3v5h5', 'M9 13h6', 'M9 17h6'],
    search: ['M4 11a7 7 0 1 0 14 0 7 7 0 1 0-14 0', 'M21 21l-4.3-4.3'],
    mail: ['M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M3.5 7.5l8.5 6 8.5-6'],
    calendar: ['M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M3 10h18', 'M8 3v4', 'M16 3v4'],
    reject: ['M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0', 'M9.5 9.5l5 5', 'M14.5 9.5l-5 5'],
    briefcase: ['M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z', 'M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7', 'M3 13h18'],
    users: ['M5.5 8.5a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0', 'M2.5 20c0-3.3 2.9-6 6.5-6s6.5 2.7 6.5 6', 'M15.5 5.3a3.4 3.4 0 0 1 0 6.4', 'M18 14.4c1.9.8 3.5 2.6 3.5 5.6'],
    clock: ['M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0', 'M12 7v5l3 2'],
    more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
    sun: ['M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0', 'M12 2v2', 'M12 20v2', 'M4.9 4.9l1.4 1.4', 'M17.7 17.7l1.4 1.4', 'M2 12h2', 'M20 12h2', 'M4.9 19.1l1.4-1.4', 'M17.7 6.3l1.4-1.4'],
  };
  // I draw one line icon as an svg element from the path lists above.
  function BuildIcon(name) {
    const svgNamespace = SvgNamespace;
    const svg = document.createElementNS(svgNamespace, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', name === 'more' ? '3.4' : IconStrokeWidth);
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('class', 'sidebar-icon');
    (IconPaths[name] || []).forEach((definition) => {
      const path = document.createElementNS(svgNamespace, 'path');
      path.setAttribute('d', definition);
      svg.appendChild(path);
    });
    return svg;
  }

  const menu = document.createElement('nav');
  menu.className = 'sidebar';
  menu.setAttribute('aria-label', 'Main navigation');
  // I put the wordmark at the top of the dark sidebar; the top bar hides its own copy on wide screens.
  const brand = document.createElement('p');
  brand.className = 'sidebar-brand';
  const brandLink = document.createElement('a');
  brandLink.className = 'sidebar-brand-link';
  brandLink.href = '/app';
  brandLink.setAttribute('aria-label', Surge.Brand.lowerName + ' ' + Surge.Brand.product + ', go to Home');
  brandLink.appendChild(document.createTextNode(Surge.Brand.lowerName));
  const brandProduct = document.createElement('span');
  brandProduct.className = 'sidebar-brand-product';
  brandProduct.textContent = Surge.Brand.product;
  brandLink.appendChild(brandProduct);
  brand.appendChild(brandLink);
  menu.appendChild(brand);
  const caption = document.createElement('p');
  caption.className = 'sidebar-caption';
  caption.textContent = isCandidate ? 'Your account' : 'Workspace';
  menu.appendChild(caption);
  const list = document.createElement('div');
  list.className = 'sidebar-items';
  // On a phone the menu is a bottom bar. It fits four links and a More button, so a longer staff menu puts the rest in a sheet
  // that opens above the bar. The sheet holds copies of the links; whichever copy is hidden by the layout is not read out.
  const MaximumBarLinks = 5;
  const hasOverflow = entries.length > MaximumBarLinks;
  const barLinkCount = hasOverflow ? MaximumBarLinks - 1 : entries.length;
  function MakeLink(entry, extraClass) {
    const link = document.createElement('a');
    link.className = 'sidebar-link' + (extraClass ? ' ' + extraClass : '');
    link.href = entry.href;
    link.appendChild(BuildIcon(entry.icon));
    // The bar on a phone has room for one short word under each icon, so every link carries both labels and the layout shows one.
    const text = document.createElement('span');
    text.className = 'sidebar-label-long';
    text.textContent = entry.label;
    link.appendChild(text);
    if (entry.short && entry.short !== entry.label) {
      const shortText = document.createElement('span');
      shortText.className = 'sidebar-label-short';
      shortText.textContent = entry.short;
      shortText.setAttribute('aria-hidden', 'true');
      link.appendChild(shortText);
      link.classList.add('has-short-label');
    }
    // I expose the current location to assistive technology as well as showing it visually.
    if (window.location.pathname === entry.href) link.setAttribute('aria-current', 'page');
    return link;
  }
  entries.forEach((entry, index) => list.appendChild(MakeLink(entry, index >= barLinkCount ? 'sidebar-link-overflow' : '')));
  if (hasOverflow) {
    const overflow = entries.slice(barLinkCount);
    const moreButton = document.createElement('button');
    moreButton.type = 'button';
    moreButton.className = 'sidebar-link sidebar-more';
    moreButton.setAttribute('aria-expanded', 'false');
    moreButton.setAttribute('aria-controls', 'sidebar-sheet');
    moreButton.appendChild(BuildIcon('more'));
    const moreText = document.createElement('span');
    moreText.textContent = 'More';
    moreButton.appendChild(moreText);
    if (overflow.some((entry) => window.location.pathname === entry.href)) moreButton.dataset.current = 'yes';
    const sheet = document.createElement('div');
    sheet.id = 'sidebar-sheet';
    sheet.className = 'sidebar-sheet';
    sheet.hidden = true;
    overflow.forEach((entry) => sheet.appendChild(MakeLink(entry, 'sidebar-sheet-link')));
    const scrim = document.createElement('div');
    scrim.className = 'sidebar-scrim';
    scrim.hidden = true;
    const SetSheet = (open) => {
      sheet.hidden = !open;
      scrim.hidden = !open;
      moreButton.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    moreButton.addEventListener('click', () => {
      SetSheet(sheet.hidden);
      if (!sheet.hidden) { const first = sheet.querySelector('a'); if (first) first.focus(); }
    });
    scrim.addEventListener('click', () => SetSheet(false));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !sheet.hidden) { SetSheet(false); moreButton.focus(); }
    });
    list.appendChild(moreButton);
    menu.append(sheet, scrim);
  }
  menu.appendChild(list);
  main.before(menu);

  // I turn the top bar's identity area into the avatar menu: the circle with initials opens a panel with the name, role,
  // email, Profile and Sign out. I move the existing elements into the panel instead of copying them, so their ids and
  // every sign-out handler that is already attached keep working.
  // I turn a display name into the one or two capital letters shown in the avatar circle.
  function BuildInitials(name) {
    const words = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    const first = Array.from(words[0])[0];
    const last = words.length > 1 ? Array.from(words[words.length - 1])[0] : '';
    return (first + last).toUpperCase();
  }
  // I build the avatar circle and its panel once, and move the existing identity elements into the panel.
  function SetUpAvatarMenu() {
    const topbar = document.querySelector('.topbar');
    if (!topbar) return;
    let who = topbar.querySelector('.who');
    if (!who) {
      who = document.createElement('div');
      who.className = 'who';
      topbar.appendChild(who);
    }
    if (who.classList.contains('avatar-ready')) return;
    const nameBlock = who.querySelector('.who-text');
    const signOutButton = who.querySelector('#shell-signout, #signout');
    const initials = BuildInitials(user.displayName || user.username);

    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'avatar-button';
    button.className = 'avatar-button';
    button.textContent = initials;
    button.setAttribute('aria-label', 'Account menu');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', 'avatar-panel');

    const panel = document.createElement('div');
    panel.id = 'avatar-panel';
    panel.className = 'avatar-panel';
    panel.hidden = true;

    const identity = document.createElement('div');
    identity.className = 'avatar-identity';
    const circle = document.createElement('span');
    circle.className = 'avatar-circle';
    circle.setAttribute('aria-hidden', 'true');
    circle.textContent = initials;
    const identityText = document.createElement('div');
    identityText.className = 'avatar-identity-text';
    if (nameBlock) identityText.appendChild(nameBlock);
    const email = document.createElement('p');
    email.className = 'avatar-email';
    // I let a long address wrap before the @ rather than in the middle of a word.
    const address = user.email || user.username || '';
    const atSign = address.indexOf('@');
    if (atSign > 0) email.append(address.slice(0, atSign), document.createElement('wbr'), address.slice(atSign));
    else email.textContent = address;
    identityText.appendChild(email);
    identity.append(circle, identityText);

    const actions = document.createElement('div');
    actions.className = 'avatar-actions';
    const profileLink = document.createElement('a');
    profileLink.className = 'avatar-item';
    profileLink.href = '/profile';
    profileLink.textContent = 'Profile';
    if (window.location.pathname === '/profile') profileLink.setAttribute('aria-current', 'page');
    actions.appendChild(profileLink);
    if (window.SurgeTheme) actions.appendChild(window.SurgeTheme.BuildButton('avatar-item'));
    if (signOutButton) actions.appendChild(signOutButton);

    panel.append(identity, actions);
    who.append(button, panel);
    who.classList.add('avatar-ready');

    // I show or hide the panel, keep aria-expanded true to what is on screen, and can send the keyboard back to the circle.
    function SetAvatarMenuOpen(open, returnFocus) {
      panel.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (!open && returnFocus) button.focus();
    }
    button.addEventListener('click', () => SetAvatarMenuOpen(panel.hidden, false));
    // Escape closes the menu and puts the keyboard back on the circle; clicking elsewhere or tabbing out also closes it.
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) SetAvatarMenuOpen(false, true);
    });
    document.addEventListener('pointerdown', (event) => {
      if (!panel.hidden && !who.contains(event.target)) SetAvatarMenuOpen(false, false);
    });
    who.addEventListener('focusout', (event) => {
      if (!panel.hidden && event.relatedTarget && !who.contains(event.relatedTarget)) SetAvatarMenuOpen(false, false);
    });
  }
  SetUpAvatarMenu();

  // A candidate can change their name on the profile page, so I update the top bar without a reload.
  document.addEventListener('surge:name-changed', (event) => {
    const name = event.detail.displayName;
    const shownName = document.getElementById('user-name');
    if (shownName) shownName.textContent = name;
    document.querySelectorAll('.avatar-button, .avatar-circle').forEach((circle) => { circle.textContent = BuildInitials(name); });
  });

  // I put the person's photo over their initials in both circles, or take it away again. If the picture will
  // not load, the initials underneath stay.
  function ShowAvatarPhoto(hasPhoto, version) {
    document.querySelectorAll('.avatar-button, .avatar-circle').forEach((circle) => {
      const previous = circle.querySelector('.avatar-photo');
      if (previous) previous.remove();
      if (!hasPhoto) return;
      const image = document.createElement('img');
      image.className = 'avatar-photo';
      image.alt = '';
      image.addEventListener('error', () => image.remove());
      image.src = '/api/profile/photo?v=' + version;
      circle.appendChild(image);
    });
  }
  ShowAvatarPhoto(user.hasPhoto, Date.now());
  // The profile page tells me when the photo changes, so I do not need a page reload.
  document.addEventListener('surge:photo-changed', (event) => ShowAvatarPhoto(event.detail.hasPhoto, event.detail.version));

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

// I give the top bar a soft shadow once the page underneath has scrolled, so it reads as sitting above the content.
// The workspace is the thing that scrolls on these pages, not the window.
(function SetUpTopbarShadow() {
  const topbar = document.querySelector('.topbar');
  const workspace = document.querySelector('.workspace');
  if (!topbar || !workspace) return;
  const Update = () => topbar.classList.toggle('is-scrolled', workspace.scrollTop > 4);
  workspace.addEventListener('scroll', Update, { passive: true });
  Update();
})();
