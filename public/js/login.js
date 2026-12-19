'use strict';

// I wire up the sign-in page: the form, the show/hide password button and the "account created" notice. It
// runs as soon as the page loads.
(function SetUpLoginPage() {
  const form = document.getElementById('login-form');
  const usernameInput = document.getElementById('username');
  const passwordInput = document.getElementById('password');
  const submitButton = document.getElementById('submit');
  const errorBox = document.getElementById('form-error');
  const notice = document.getElementById('notice');

  Surge.SetUpPasswordToggle(document.getElementById('toggle-password'), [passwordInput]);
  Surge.SetUpEnterToAdvance(form);
  Surge.SetUpBackButtonProtection({ signedInPage: false });

  const query = new URLSearchParams(window.location.search);
  if (query.get('registered') === '1') Surge.ShowText(notice, query.get('email') === 'off'
    ? 'Your account was created, but email delivery is unavailable. Contact the administrator to arrange verification.'
    : 'Your account was created. Check your email and verify it before applying.');
  if (query.get('expired') === '1') Surge.ShowText(notice, 'You were signed out because your session ended. Please sign in again.');
  if (query.get('reset') === '1') Surge.ShowText(notice, 'Your password has been changed. Sign in with the new one.');
  if (query.get('verified') === '1') Surge.ShowText(notice, 'Your email is verified. You can now sign in.');
  if (query.get('verified') === '0') Surge.ShowText(notice, 'That verification link is invalid or expired. Sign in and request another link.');

  // I pick the message to show for a failed request: the server's own wording when it sent one (so the text
  // for a wrong sign-in is written in one place, in AuthRoutes.js), or the built-in fallback when it did not.
  function ChooseServerMessage(result, fallbackMessage) {
    return result.data && typeof result.data.error === 'string' && result.data.error ? result.data.error : fallbackMessage;
  }

  // I show an error above the button, clear the password box and put the cursor back in it, so the person can
  // retype straight away. Clearing the password means a wrong one is never left on screen.
  function ShowError(message) {
    Surge.ShowText(errorBox, message);
    passwordInput.value = '';
    passwordInput.focus();
  }

  // I run this when the form is submitted: I check both boxes are filled, send the details to the server and
  // either move on to the workspace or show a friendly error. The button is disabled while waiting so a double
  // click cannot send the request twice. The wording for wrong details comes from the server and is
  // deliberately vague about which part was wrong, so it cannot help anyone guess usernames.
  async function SubmitLogin(event) {
    event.preventDefault();
    Surge.HideText(errorBox);

    const username = usernameInput.value.trim();
    const password = passwordInput.value;
    if (!username || !password) {
      Surge.ShowText(errorBox, 'Please enter both your username and password.');
      (username ? passwordInput : usernameInput).focus();
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = 'Signing in...';
    try {
      const result = await Surge.PostJson('/api/auth/login', { username, password });
      if (result.status === 200) {
        form.reset();
        window.location.assign('/app');
        return;
      }
      if (result.status === 429) {
        ShowError(ChooseServerMessage(result, 'Too many unsuccessful attempts. Please wait a few minutes before trying again.'));
      } else if (result.status === 400 || result.status === 401) {
        ShowError(ChooseServerMessage(result, "That username and password don't match. Please check them and try again."));
      } else {
        ShowError('Something went wrong on our side. Please try again in a moment.');
      }
    } catch (error) {
      ShowError("We couldn't reach the server. Please check your connection and try again.");
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = 'Sign in';
    }
  }

  form.addEventListener('submit', SubmitLogin);
})();
