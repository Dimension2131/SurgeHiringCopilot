// I put a small "Theme: Auto / Light / Dark" button on the pages that have no avatar menu: in the header's button group on the
// public vacancies page, and as a pill in the top corner on sign-in, create account, the password pages, no access and the 404
// page. The signed-in pages get the same button inside their avatar menu from SideMenu.js (which also removes the public
// header's copy once it knows the person is signed in). The button itself comes from Theme.js.
(function AddThemeButton() {
  'use strict';
  if (!window.SurgeTheme || document.getElementById('theme-toggle')) return;
  const publicHeader = document.getElementById('public-career-nav');
  if (publicHeader) {
    publicHeader.insertBefore(window.SurgeTheme.BuildButton('button-link secondary-link theme-inline'), publicHeader.firstChild);
    return;
  }
  document.body.appendChild(window.SurgeTheme.BuildButton('theme-float'));
})();
