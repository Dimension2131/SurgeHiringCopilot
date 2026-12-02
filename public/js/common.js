'use strict';

// Small helpers shared by the page scripts, collected under one name (Surge) so they are easy to find.
// Everything the server sends is put on the page with textContent, never innerHTML, so text coming
// from the server can never be run as code (that would be a cross-site scripting hole).
window.Surge = (function CreateSurgeHelpers() {
  // The sign-in and sign-up requests are the only ones where a 401 is an ordinary answer ("wrong details"),
  // so they must not trigger the automatic return to the sign-in page described below.
  const EndpointsWhereUnauthorisedIsNormal = ['/api/auth/login', '/api/auth/register'];

  // Sends the person back to the sign-in page when the server says they are no longer signed in (for example
  // the session timed out while the page was open). Doing it here, for every request, means no page can forget
  // to handle an expired session.
  function ReturnToSignInIfSignedOut(url, response) {
    if (response.status === 401 && !EndpointsWhereUnauthorisedIsNormal.some((endpoint) => url.startsWith(endpoint))) {
      window.location.replace('/');
    }
  }

  // Says whether the browser has just brought this page back from its history (the Back or Forward button)
  // instead of loading it fresh. Browsers can restore a page exactly as it was left, including typed text, so
  // pages use this to wipe what a previous visitor typed. I check both signs: "persisted" (restored from
  // memory) and a navigation type of back_forward (reloaded from history).
  function WasRevisited(event) {
    const navigation = window.performance.getEntriesByType('navigation')[0];
    return Boolean(event.persisted || (navigation && navigation.type === 'back_forward'));
  }

  // Sends a JSON request (POST, PATCH...) to the server and gives back the status code plus the JSON reply.
  // It adds the headers the server's request guard requires. If the reply is not JSON I return null
  // for the data instead of crashing, so the page can still show a sensible message.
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

  // Sends a JSON POST request. Most of the pages only ever need POST, so this saves repeating the word.
  function PostJson(url, payload) {
    return SendJson('POST', url, payload);
  }

  // Fetches JSON from the server with a GET request and returns the status code plus the reply (or null
  // data if the reply was not JSON). Reading data needs no special headers.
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

  // Puts a message into an element and makes it visible. Used for errors and notices.
  function ShowText(element, message) {
    element.textContent = message;
    element.hidden = false;
  }

  // Clears an element's message and hides it again.
  function HideText(element) {
    element.textContent = '';
    element.hidden = true;
  }

  // Makes a "Show / Hide" button reveal or hide the typed password in one or more password boxes.
  // It helps people catch typing mistakes, and aria-pressed tells screen readers which state it is in.
  function SetUpPasswordToggle(toggleButton, inputs) {
    toggleButton.addEventListener('click', () => {
      const show = toggleButton.getAttribute('aria-pressed') !== 'true';
      inputs.forEach((input) => { input.type = show ? 'text' : 'password'; });
      toggleButton.setAttribute('aria-pressed', String(show));
      toggleButton.textContent = show ? 'Hide' : 'Show';
    });
    // If the page comes back from history, the password must be hidden again, not left on show.
    window.addEventListener('pageshow', (event) => {
      if (WasRevisited(event)) {
        inputs.forEach((input) => { input.type = 'password'; });
        toggleButton.setAttribute('aria-pressed', 'false');
        toggleButton.textContent = 'Show';
      }
    });
  }

  // Protects a page against the Back and Forward buttons. When the page is brought back from history it clears
  // every form (so nothing typed earlier, especially a password, is still showing), and on a page for
  // signed-in people it checks the session straight away, so someone who signed out cannot keep reading the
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

  // Runs a piece of work while a button is switched off, then switches it back on. It stops a double click from
  // sending the same change twice. If there is no button (for example an older browser that does not say which
  // button submitted a form) the work simply runs.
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

  // Makes the Enter key move to the next box in a form (username, then password, and so on) instead of
  // sending the form half-filled. On the last box Enter is left alone, so the browser presses the form's
  // submit button as usual. Boxes for longer text (textareas) keep Enter for new lines, drop-down lists and
  // buttons keep their own behaviour, and hidden or disabled boxes are skipped. Enter during text
  // composition (for example typing Japanese or Chinese) is ignored, because there it confirms a word.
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

  return {
    SendJson, PostJson, GetJson, ShowText, HideText, SetUpPasswordToggle, SetUpEnterToAdvance,
    SetUpBackButtonProtection, RunWithButtonDisabled,
  };
})();
