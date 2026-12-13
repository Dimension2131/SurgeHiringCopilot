'use strict';

// I request a reset without showing whether an email belongs to an account.
(function SetUpForgotPasswordPage() {
  const form = document.getElementById('forgot-form');
  const message = document.getElementById('message');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    Surge.RunWithButtonDisabled(event.submitter, async () => {
      const result = await Surge.PostJson('/api/auth/forgot-password', { email: document.getElementById('email').value });
      if (result.status === 200) Surge.ShowText(message, result.data.message);
      else Surge.ShowText(message, 'Please wait before trying again.');
    });
  });
})();
