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
