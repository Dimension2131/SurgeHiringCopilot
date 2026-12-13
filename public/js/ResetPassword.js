'use strict';

// I submit the one-time token from the email link with the new password, then return to sign-in.
(function SetUpResetPasswordPage() {
  const form = document.getElementById('reset-form');
  const message = document.getElementById('message');
  const token = new URLSearchParams(window.location.search).get('token') || '';
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    Surge.RunWithButtonDisabled(event.submitter, async () => {
      const password = document.getElementById('password').value;
      if (password !== document.getElementById('confirm').value) {
        Surge.ShowText(message, 'The two passwords do not match.');
        return;
      }
      const result = await Surge.PostJson('/api/auth/reset-password', { token, password });
      if (result.status === 200) window.location.replace('/?reset=1');
      else Surge.ShowText(message, (result.data && result.data.error) || 'That reset link is invalid or expired.');
    });
  });
})();
