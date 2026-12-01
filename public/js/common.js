'use strict';

// Small helpers shared by the page scripts, collected under one name (Surge) so they are easy to find.
// Everything the server sends is put on the page with textContent, never innerHTML, so text coming
// from the server can never be run as code (that would be a cross-site scripting hole).
window.Surge = (function CreateSurgeHelpers() {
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

  return { SendJson, PostJson, GetJson, ShowText, HideText, SetUpPasswordToggle, SetUpEnterToAdvance };
})();
