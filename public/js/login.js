'use strict';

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

  function ChooseServerMessage(result, fallbackMessage) {
    return result.data && typeof result.data.error === 'string' && result.data.error ? result.data.error : fallbackMessage;
  }

  function ShowError(message) {
    Surge.ShowText(errorBox, message);
    passwordInput.value = '';
    passwordInput.focus();
  }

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
