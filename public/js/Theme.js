(function ApplyTheme() {
  'use strict';

  const StorageKey = 'surge-theme';
  const Choices = ['auto', 'light', 'dark'];
  const DeviceIsDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function GetChoice() {
    try {
      const saved = window.localStorage.getItem(StorageKey);
      return saved === 'light' || saved === 'dark' ? saved : 'auto';
    } catch (error) {
      return 'auto';
    }
  }

  function Apply(choice) {
    const chosen = choice || GetChoice();
    const dark = chosen === 'dark' || (chosen === 'auto' && Boolean(DeviceIsDark) && DeviceIsDark.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.themeChoice = chosen;
  }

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

  function NextChoice() {
    const current = document.documentElement.dataset.themeChoice || GetChoice();
    return Choices[(Choices.indexOf(current) + 1) % Choices.length];
  }

  function ChoiceIsDark(choice) {
    return choice === 'dark' || (choice === 'auto' && Boolean(DeviceIsDark) && DeviceIsDark.matches);
  }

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
  if (DeviceIsDark) {
    if (DeviceIsDark.addEventListener) DeviceIsDark.addEventListener('change', () => { if (GetChoice() === 'auto') Apply(); });
    else if (DeviceIsDark.addListener) DeviceIsDark.addListener(() => { if (GetChoice() === 'auto') Apply(); });
  }
  window.addEventListener('storage', (event) => { if (event.key === StorageKey || event.key === null) Apply(); });

  const Labels = { auto: 'Theme: Auto', light: 'Theme: Light', dark: 'Theme: Dark' };
  const Hints = { auto: 'Follows your device. Press to use Light.', light: 'Press to use Dark.', dark: 'Press to follow your device.' };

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

  function IsDark() { return document.documentElement.dataset.theme === 'dark'; }
  function OnChange(callback) {
    new MutationObserver(() => callback(IsDark())).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  window.SurgeTheme = Object.freeze({ GetChoice, SetChoice, NextChoice, Choices, BuildButton, IsDark, OnChange });
})();
