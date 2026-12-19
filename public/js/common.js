'use strict';

// These are small helpers shared by the page scripts, collected under one name (Surge) so they are easy to
// find. I put everything the server sends on the page with textContent, never innerHTML, so text coming
// from the server can never be run as code (that would be a cross-site scripting hole).
window.Surge = (function CreateSurgeHelpers() {
  // The server puts the brand (set in the .env file) into a <meta name="app-brand"> tag on every page. Pages that write
  // the name or send the request-guard header take it from here, so nothing in the scripts spells the name out.
  const Brand = (function ReadBrand() {
    const fallback = { name: 'Surge', lowerName: 'surge', product: 'Hiring Copilot', careers: 'Careers', requestMarker: 'SurgeApp' };
    const tag = typeof document !== 'undefined' && document.querySelector ? document.querySelector('meta[name="app-brand"]') : null;
    if (!tag) return Object.freeze(fallback);
    return Object.freeze({ name: tag.content || fallback.name, lowerName: tag.dataset.lower || fallback.lowerName, product: tag.dataset.product || fallback.product,
      careers: tag.dataset.careers || fallback.careers, requestMarker: tag.dataset.marker || fallback.requestMarker });
  })();

  // I treat a 401 as an ordinary answer ("wrong details") only for the sign-in and sign-up requests, so they
  // must not trigger the automatic return to the sign-in page described below.
  const EndpointsWhereUnauthorisedIsNormal = ['/api/auth/login', '/api/auth/register'];
  let CurrentUserRequest = null;

  // I send the person to the sign-in page and tell it why (?expired=1), so the page can say their session
  // ended instead of leaving them wondering why they were thrown out. Several requests can fail at once when
  // a session ends, so I only start the redirect once.
  let IsLeavingForSignIn = false;
  function GoToSignIn() {
    if (IsLeavingForSignIn) return;
    IsLeavingForSignIn = true;
    window.location.replace('/?expired=1');
  }

  // I send the person back to the sign-in page when the server says they are no longer signed in (for example
  // the session timed out while the page was open). Doing it here, for every request, means no page can forget
  // to handle an expired session.
  function ReturnToSignInIfSignedOut(url, response) {
    if (response.status === 401 && !EndpointsWhereUnauthorisedIsNormal.some((endpoint) => url.startsWith(endpoint))) {
      GoToSignIn();
    }
  }

  // I say whether the browser has just brought this page back from its history (the Back or Forward button)
  // instead of loading it fresh. Browsers can restore a page exactly as it was left, including typed text, so
  // pages use this to wipe what a previous visitor typed. I check both signs: "persisted" (restored from
  // memory) and a navigation type of back_forward (reloaded from history).
  function WasRevisited(event) {
    const navigation = window.performance.getEntriesByType('navigation')[0];
    return Boolean(event.persisted || (navigation && navigation.type === 'back_forward'));
  }

  // I send a JSON request (POST, PATCH...) to the server and give back the status code plus the JSON reply. I
  // add the headers the server's request guard requires. If the reply is not JSON I return null for the data
  // instead of crashing, so the page can still show a sensible message.
  async function SendJson(method, url, payload, options) {
    const response = await fetch(url, {
      method,
      keepalive: Boolean(options && options.keepalive),
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': Brand.requestMarker },
      body: JSON.stringify(payload || {}),
    });
    ReturnToSignInIfSignedOut(url, response);
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    return { status: response.status, data };
  }

  // I send a JSON POST request. Most of the pages only ever need POST, so this saves repeating the word.
  function PostJson(url, payload) {
    return SendJson('POST', url, payload);
  }

  // I fetch JSON from the server with a GET request and return the status code plus the reply (or null data
  // if the reply was not JSON). Reading data needs no special headers.
  async function GetJson(url) {
    const response = await fetch(url, { credentials: 'same-origin' });
    ReturnToSignInIfSignedOut(url, response);
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    return { status: response.status, data };
  }

  // I share one identity request between the navigation shell and page scripts, so a page does not ask the
  // server for the same signed-in user several times while it is loading.
  function GetCurrentUser() {
    if (!CurrentUserRequest) {
      CurrentUserRequest = fetch('/api/auth/me', { credentials: 'same-origin' }).then(async (response) => {
        let data = null;
        try { data = await response.json(); } catch (error) { data = null; }
        return { status: response.status, data };
      }).catch((error) => {
        CurrentUserRequest = null;
        throw error;
      });
    }
    return CurrentUserRequest;
  }

  // I put a message into an element and make it visible. I use it for errors and notices.
  function ShowText(element, message) {
    element.textContent = message;
    element.hidden = false;
  }

  // I clear an element's message and hide it again.
  function HideText(element) {
    element.textContent = '';
    element.hidden = true;
  }

  // I make a "Show / Hide" button reveal or hide the typed password in one or more password boxes. It helps
  // people catch typing mistakes, and aria-pressed tells screen readers which state it is in.
  function SetUpPasswordToggle(toggleButton, inputs) {
    toggleButton.addEventListener('click', () => {
      const show = toggleButton.getAttribute('aria-pressed') !== 'true';
      inputs.forEach((input) => { input.type = show ? 'text' : 'password'; });
      toggleButton.setAttribute('aria-pressed', String(show));
      toggleButton.textContent = show ? 'Hide' : 'Show';
    });
    // If the page comes back from history, I hide the password again instead of leaving it on show.
    window.addEventListener('pageshow', (event) => {
      if (WasRevisited(event)) {
        inputs.forEach((input) => { input.type = 'password'; });
        toggleButton.setAttribute('aria-pressed', 'false');
        toggleButton.textContent = 'Show';
      }
    });
  }

  // I protect a page against the Back and Forward buttons. When the page is brought back from history I clear
  // every form (so nothing typed earlier, especially a password, is still showing), and on a page for
  // signed-in people I check the session straight away, so someone who signed out cannot keep reading the
  // page by pressing Back (the check sends them to the sign-in page if they are signed out).
  function SetUpBackButtonProtection(options) {
    window.addEventListener('pageshow', (event) => {
      if (!WasRevisited(event)) {
        return;
      }
      document.querySelectorAll('form').forEach((form) => form.reset());
      if (options && options.signedInPage) {
        GetJson('/api/auth/me').catch(() => {});
      }
    });
  }

  // I count the success messages shown, so a finished piece of work can tell whether it succeeded.
  let SuccessNoticeCount = 0;
  const SavedTickMilliseconds = 1600;

  // I put a tick after a button's label for a moment. The tick is drawn by the stylesheet, so the label and the button's
  // meaning for screen readers do not change (the success message already announces the result).
  function FlashSaved(button) {
    if (!button.isConnected || button.hidden) return;
    window.clearTimeout(Number(button.dataset.savedTimer));
    button.classList.add('is-saved');
    button.dataset.savedTimer = String(window.setTimeout(() => button.classList.remove('is-saved'), SavedTickMilliseconds));
  }

  // I run a piece of work while a button is switched off, then switch it back on. It stops a double click
  // from sending the same change twice. If there is no button (for example an older browser that does not say
  // which button submitted a form) the work simply runs.
  async function RunWithButtonDisabled(button, work) {
    const successesBefore = SuccessNoticeCount;
    if (button) {
      button.disabled = true;
    }
    try {
      await work();
    } finally {
      if (button) {
        button.disabled = false;
        // If the work ended with a success message and this button is still on the page, it shows a tick for a moment,
        // so the confirmation is where the person just pressed and not only in the corner.
        if (SuccessNoticeCount > successesBefore) FlashSaved(button);
      }
    }
  }

  // I make the Enter key move to the next box in a form (username, then password, and so on) instead of
  // sending the form half-filled. On the last box I leave Enter alone, so the browser presses the form's submit
  // button as usual. Boxes for longer text (textareas) keep Enter for new lines, drop-down lists and buttons
  // keep their own behaviour, and hidden or disabled boxes are skipped. I ignore Enter during text composition
  // (for example typing Japanese or Chinese), because there it confirms a word.
  function SetUpEnterToAdvance(form) {
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
        return;
      }
      if (!(event.target instanceof HTMLInputElement)) {
        return;
      }
      const boxes = Array.from(form.querySelectorAll('input, select, textarea'))
        .filter((box) => !box.disabled && box.type !== 'hidden' && box.offsetParent !== null);
      const nextBox = boxes[boxes.indexOf(event.target) + 1];
      if (nextBox) {
        event.preventDefault();
        nextBox.focus();
      }
    });
  }


  // I show a small success message at the bottom right of the screen. It closes by itself after six seconds, waits
  // while the mouse or the keyboard focus is on it, and has a close button. I only use it for things that worked;
  // errors stay next to the thing that failed, where the person is already looking.
  const NoticeVisibleMilliseconds = 6000;
  const MaximumVisibleNotices = 4;
  const UndoWindowMilliseconds = 7000;

  // I remove a notice to make room. An Undo notice that is pushed out counts as accepted, so the action is not lost.
  function RemoveNotice(notice) {
    if (notice.commitNow) notice.commitNow();
    else notice.remove();
  }
  const NoticeRegionId = 'notice-region';

  // I find the box that holds the messages, or make it. The box is a polite live region, so a screen reader
  // reads each new message out without pulling focus away from what the person is doing.
  function FindOrCreateNoticeRegion() {
    let region = document.getElementById(NoticeRegionId);
    if (!region) {
      region = document.createElement('div');
      region.id = NoticeRegionId;
      region.className = 'notice-region';
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', 'polite');
      document.body.appendChild(region);
    }
    return region;
  }

  // I build one message with its close button and its six-second timer, which stops while it is being read.
  function ShowSuccessNotice(message) {
    SuccessNoticeCount += 1;
    const region = FindOrCreateNoticeRegion();
    // The same message twice in a row would only stack up, so I replace the older copy.
    Array.from(region.children).filter((older) => older.dataset.message === message).forEach((older) => older.remove());
    while (region.children.length >= MaximumVisibleNotices) RemoveNotice(region.firstElementChild);

    const notice = document.createElement('div');
    notice.className = 'surge-notice';
    notice.dataset.message = message;
    const text = document.createElement('p');
    text.className = 'surge-notice-text';
    text.textContent = message;
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'surge-notice-close';
    closeButton.setAttribute('aria-label', 'Close notification');
    closeButton.textContent = '\u00d7';
    notice.append(text, closeButton);
    region.appendChild(notice);

    let millisecondsLeft = NoticeVisibleMilliseconds;
    let startedAt = 0;
    let timerId = null;
    const StartTimer = () => {
      if (timerId !== null) return;
      startedAt = Date.now();
      timerId = window.setTimeout(() => notice.remove(), millisecondsLeft);
    };
    const PauseTimer = () => {
      if (timerId === null) return;
      window.clearTimeout(timerId);
      timerId = null;
      millisecondsLeft = Math.max(millisecondsLeft - (Date.now() - startedAt), 1000);
    };
    notice.addEventListener('mouseenter', PauseTimer);
    notice.addEventListener('mouseleave', StartTimer);
    notice.addEventListener('focusin', PauseTimer);
    notice.addEventListener('focusout', (event) => { if (!notice.contains(event.relatedTarget)) StartTimer(); });

    // After the close button is used from the keyboard, I hand focus back to where the person was.
    const previouslyFocused = document.activeElement;
    closeButton.addEventListener('click', () => {
      const hadFocus = notice.contains(document.activeElement);
      PauseTimer();
      notice.remove();
      if (hadFocus && previouslyFocused && previouslyFocused !== document.body && previouslyFocused.isConnected) previouslyFocused.focus();
    });
    StartTimer();
  }

  // I put a whole number into an element. People who have not asked for less motion see it count up from zero in a
  // quarter of a second; everyone else, and every screen reader, gets the final number straight away.
  function CountUp(element, total) {
    element.textContent = String(total);
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !Number.isInteger(total) || total < 2 || total > 100000 || !window.requestAnimationFrame) return;
    const duration = 450;
    const started = performance.now();
    const Step = (now) => {
      const progress = Math.min((now - started) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = String(progress < 1 ? Math.round(total * eased) : total);
      if (progress < 1) window.requestAnimationFrame(Step);
    };
    element.textContent = '0';
    window.requestAnimationFrame(Step);
  }

  // I show a notice with an Undo button for an action that can be taken back. The action is only really done when the time
  // runs out (or the notice is closed, or the person leaves the page), so Undo has nothing to restore: the server never
  // heard about it. onUndo puts the screen back; onCommit does the real work and gets { keepalive } so it can still finish
  // while the page is closing. Each notice settles exactly once.
  function ShowUndoNotice(message, handlers) {
    const region = FindOrCreateNoticeRegion();
    while (region.children.length >= MaximumVisibleNotices) RemoveNotice(region.firstElementChild);
    const notice = document.createElement('div');
    notice.className = 'surge-notice surge-notice-undo';
    const text = document.createElement('p');
    text.className = 'surge-notice-text';
    text.textContent = message;
    const undoButton = document.createElement('button');
    undoButton.type = 'button';
    undoButton.className = 'surge-notice-action';
    undoButton.textContent = 'Undo';
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'surge-notice-close';
    closeButton.setAttribute('aria-label', 'Dismiss and keep it deleted');
    closeButton.textContent = '\u00d7';
    const bar = document.createElement('span');
    bar.className = 'surge-notice-timer';
    bar.setAttribute('aria-hidden', 'true');
    bar.style.animationDuration = UndoWindowMilliseconds + 'ms';
    notice.append(text, undoButton, closeButton, bar);
    region.appendChild(notice);

    let settled = false;
    let timerId = null;
    let startedAt = 0;
    let millisecondsLeft = UndoWindowMilliseconds;
    const Settle = (outcome, options) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      window.removeEventListener('pagehide', OnPageHide);
      notice.remove();
      if (outcome === 'undo' && handlers.onUndo) handlers.onUndo();
      if (outcome === 'commit' && handlers.onCommit) handlers.onCommit(options || { keepalive: false });
    };
    const OnPageHide = () => Settle('commit', { keepalive: true });
    const StartTimer = () => {
      if (settled || timerId !== null) return;
      startedAt = Date.now();
      bar.style.animationPlayState = 'running';
      timerId = window.setTimeout(() => Settle('commit'), millisecondsLeft);
    };
    const PauseTimer = () => {
      if (timerId === null) return;
      window.clearTimeout(timerId);
      timerId = null;
      millisecondsLeft = Math.max(millisecondsLeft - (Date.now() - startedAt), 1500);
      bar.style.animationPlayState = 'paused';
    };
    notice.addEventListener('mouseenter', PauseTimer);
    notice.addEventListener('mouseleave', StartTimer);
    notice.addEventListener('focusin', PauseTimer);
    notice.addEventListener('focusout', (event) => { if (!notice.contains(event.relatedTarget)) StartTimer(); });
    notice.commitNow = () => Settle('commit');
    undoButton.addEventListener('click', () => Settle('undo'));
    closeButton.addEventListener('click', () => Settle('commit'));
    window.addEventListener('pagehide', OnPageHide);
    StartTimer();
  }

  // I make the message box as soon as the page exists, because a live region has to be there before its first
  // message for screen readers to announce that message.
  if (document.body) FindOrCreateNoticeRegion();
  else document.addEventListener('DOMContentLoaded', FindOrCreateNoticeRegion, { once: true });

  return {
    SendJson, PostJson, GetJson, GetCurrentUser, GoToSignIn, ShowText, HideText, SetUpPasswordToggle, SetUpEnterToAdvance,
    SetUpBackButtonProtection, RunWithButtonDisabled, ShowSuccessNotice, ShowUndoNotice, CountUp, Brand,
  };
})();

// I make the "surge" wordmark in every top bar a link home, so no page is a dead end. "/" is the sign-in page, and it sends a
// signed-in person straight on to their workspace. On the sign-in page itself there is nothing to link to.
(function LinkWordmarksHome() {
  function Link() {
    if (window.location.pathname === '/') return;
    document.querySelectorAll('.wordmark').forEach((mark) => {
      if (mark.querySelector('a') || mark.closest('.sidebar')) return;
      const link = document.createElement('a');
      link.className = 'wordmark-link';
      link.href = '/';
      link.setAttribute('aria-label', 'Home');
      while (mark.firstChild) link.appendChild(mark.firstChild);
      mark.appendChild(link);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', Link); else Link();
})();
