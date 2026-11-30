'use strict';

// Wires up the sign-in page: the form, the show/hide password button and the "account created" notice.
// It runs as soon as the page loads.
(function SetUpLoginPage() {
  const form = document.getElementById('login-form');
  const usernameInput = document.getElementById('username');
  const passwordInput = document.getElementById('password');
  const submitButton = document.getElementById('submit');
  const errorBox = document.getElementById('form-error');
  const notice = document.getElementById('notice');

  Surge.SetUpPasswordToggle(document.getElementById('toggle-password'), [passwordInput]);

  if (new URLSearchParams(window.location.search).get('registered') === '1') {
    Surge.ShowText(notice, 'Your account is ready. Sign in to get started.');
  }

  // Shows an error above the button, clears the password box and puts the cursor back in it, so the
  // person can retype straight away. Clearing the password means a wrong one is never left on screen.
  function ShowError(message) {
    Surge.ShowText(errorBox, message);
    passwordInput.value = '';
    passwordInput.focus();
  }

  // Runs when the form is submitted: checks both boxes are filled, sends the details to the server and
  // either moves on to the workspace or shows a friendly error. The button is disabled while waiting so
  // a double click cannot send the request twice. The wording for wrong details is deliberately vague
  // about which part was wrong, to match the server and not help anyone guess usernames.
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
        window.location.assign('/app');
        return;
      }
      if (result.status === 429) {
        ShowError('Too many unsuccessful attempts. Please wait a few minutes before trying again.');
      } else if (result.status === 400 || result.status === 401) {
        ShowError("That username and password don't match. Please check them and try again.");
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
