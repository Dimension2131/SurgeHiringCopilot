'use strict';

// These are small helpers shared by the page scripts, collected under one name (Surge) so they are easy to
// find. I put everything the server sends on the page with textContent, never innerHTML, so text coming
// from the server can never be run as code (that would be a cross-site scripting hole).
window.Surge = (function CreateSurgeHelpers() {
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
  async function SendJson(method, url, payload) {
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SurgeApp' },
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

  // I run a piece of work while a button is switched off, then switch it back on. It stops a double click
  // from sending the same change twice. If there is no button (for example an older browser that does not say
  // which button submitted a form) the work simply runs.
  async function RunWithButtonDisabled(button, work) {
    if (button) {
      button.disabled = true;
    }
    try {
      await work();
    } finally {
      if (button) {
        button.disabled = false;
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
    const region = FindOrCreateNoticeRegion();
    // The same message twice in a row would only stack up, so I replace the older copy.
    Array.from(region.children).filter((older) => older.dataset.message === message).forEach((older) => older.remove());
    while (region.children.length >= MaximumVisibleNotices) region.firstElementChild.remove();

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

  // I make the message box as soon as the page exists, because a live region has to be there before its first
  // message for screen readers to announce that message.
  if (document.body) FindOrCreateNoticeRegion();
  else document.addEventListener('DOMContentLoaded', FindOrCreateNoticeRegion, { once: true });

  return {
    SendJson, PostJson, GetJson, GetCurrentUser, GoToSignIn, ShowText, HideText, SetUpPasswordToggle, SetUpEnterToAdvance,
    SetUpBackButtonProtection, RunWithButtonDisabled, ShowSuccessNotice,
  };
})();
