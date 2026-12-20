// I choose the colour theme (light or dark) for the signed-in pages. I load first, in the head and without "defer",
// so the right theme is on the page before anything is painted and there is no flash of the wrong colours.
// The choice is Auto (follow the device), Light or Dark. It is kept in this browser only, and a missing or
// unreadable store simply means Auto. The colours themselves live in site.css, under :root[data-theme="dark"].
(function ApplyTheme() {
  'use strict';

  const StorageKey = 'surge-theme';
  const Choices = ['auto', 'light', 'dark'];
  const DeviceIsDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  // I read the saved choice. Anything I do not recognise counts as Auto.
  function GetChoice() {
    try {
      const saved = window.localStorage.getItem(StorageKey);
      return saved === 'light' || saved === 'dark' ? saved : 'auto';
    } catch (error) {
      return 'auto';
    }
  }

  // I put a theme on the page: the given choice (the saved one by default), where Auto means whatever the device prefers.
  function Apply(choice) {
    const chosen = choice || GetChoice();
    const dark = chosen === 'dark' || (chosen === 'auto' && Boolean(DeviceIsDark) && DeviceIsDark.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.themeChoice = chosen;
  }

  // I save a new choice and apply it at once. If the browser will not store it, the page still switches and
  // the choice simply lasts until the page is closed.
  function SetChoice(choice) {
    if (!Choices.includes(choice)) return GetChoice();
    try {
      if (choice === 'auto') window.localStorage.removeItem(StorageKey);
      else window.localStorage.setItem(StorageKey, choice);
    } catch (error) {
      // Not stored; Apply below still shows it for now.
    }
    Apply(choice);
    return choice;
  }

  // I say which choice comes after the current one in the cycle Auto, Light, Dark.
  function NextChoice() {
    const current = document.documentElement.dataset.themeChoice || GetChoice();
    return Choices[(Choices.indexOf(current) + 1) % Choices.length];
  }

  // I say whether a choice would put the page in dark colours right now.
  function ChoiceIsDark(choice) {
    return choice === 'dark' || (choice === 'auto' && Boolean(DeviceIsDark) && DeviceIsDark.matches);
  }

  // I run a theme change as a circle that grows from the button, where the browser can do it (document.startViewTransition,
  // same page only). Without it, with reduced motion, or when the choice would not change the colours (Auto to Light on a
  // light device), the change is simply instant. The change itself always runs, so nothing depends on the animation.
  function ChangeWithReveal(change, origin, nextChoice) {
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root = document.documentElement;
    if (reduced || typeof document.startViewTransition !== 'function' || ChoiceIsDark(nextChoice) === (root.dataset.theme === 'dark')) {
      change();
      return;
    }
    const box = origin.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    let transition;
    // The class switches off the page-switch names, so only the circle runs.
    root.classList.add('theme-reveal');
    try {
      transition = document.startViewTransition(change);
    } catch (error) {
      root.classList.remove('theme-reveal');
      change();
      return;
    }
    const Clear = () => root.classList.remove('theme-reveal');
    transition.finished.then(Clear, Clear);
    transition.ready.then(() => {
      root.animate(
        { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)'] },
        { duration: 320, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(() => {});
  }

  Apply();
  // On Auto the page follows the device when it switches (for example at sunset), and other tabs follow a choice made here.
  if (DeviceIsDark) {
    if (DeviceIsDark.addEventListener) DeviceIsDark.addEventListener('change', () => { if (GetChoice() === 'auto') Apply(); });
    else if (DeviceIsDark.addListener) DeviceIsDark.addListener(() => { if (GetChoice() === 'auto') Apply(); });
  }
  window.addEventListener('storage', (event) => { if (event.key === StorageKey || event.key === null) Apply(); });

  const Labels = { auto: 'Theme: Auto', light: 'Theme: Light', dark: 'Theme: Dark' };
  const Hints = { auto: 'Follows your device. Press to use Light.', light: 'Press to use Dark.', dark: 'Press to follow your device.' };

  // I build the button that cycles the theme: Auto (follows the device), Light, Dark. Its words always say the current
  // choice, so a screen reader hears the change, and it keeps itself right when another tab changes the choice.
  function BuildButton(className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'theme-toggle';
    button.className = className || '';
    function Show() {
      const choice = document.documentElement.dataset.themeChoice || GetChoice();
      button.textContent = Labels[choice];
      button.title = Hints[choice];
    }
    button.addEventListener('click', () => {
      const next = NextChoice();
      ChangeWithReveal(() => { SetChoice(next); Show(); }, button, next);
    });
    window.addEventListener('storage', Show);
    Show();
    return button;
  }

  // I call back whenever the page changes between light and dark (a press of the button, another tab, or the device in
  // Auto), so a canvas can redraw in the new colours. I also say right now whether the page is dark.
  function IsDark() { return document.documentElement.dataset.theme === 'dark'; }
  function OnChange(callback) {
    new MutationObserver(() => callback(IsDark())).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  window.SurgeTheme = Object.freeze({ GetChoice, SetChoice, NextChoice, Choices, BuildButton, IsDark, OnChange });
})();
