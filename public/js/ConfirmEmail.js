'use strict';

// I confirm a new email address only when the person presses the button, never just because the page was opened.
(function SetUpConfirmEmailPage() {
  const button = document.getElementById('confirm-button');
  const errorBox = document.getElementById('confirm-error');
  const token = new URLSearchParams(window.location.search).get('token') || '';
  button.addEventListener('click', () => {
    Surge.RunWithButtonDisabled(button, async () => {
      Surge.HideText(errorBox);
      const result = await Surge.PostJson('/api/auth/confirm-email-change', { token });
      if (result.status !== 200) {
        Surge.ShowText(errorBox, (result.data && result.data.error) || 'That did not work.');
        return;
      }
      button.hidden = true;
      document.getElementById('confirm-hint').hidden = true;
      Surge.ShowText(document.getElementById('confirm-done'), 'Your email address has been changed.');
    });
  });
})();
