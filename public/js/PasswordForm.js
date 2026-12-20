'use strict';

(function SetUpChangePasswordPage() {
  const form = document.getElementById('password-form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    Surge.RunWithButtonDisabled(event.submitter, async () => {
      const result = await Surge.PostJson('/api/auth/change-password', {
        current: document.getElementById('current').value,
        next: document.getElementById('next').value,
      });
      if (result.status === 200) {
        const saved = document.getElementById('saved');
        if (saved) {
          form.reset();
          Surge.HideText(document.getElementById('error'));
          Surge.ShowText(saved, 'Your password has been changed.');
        } else {
          window.location.replace('/app');
        }
      } else {
        Surge.ShowText(document.getElementById('error'), (result.data && result.data.error) || 'That did not work.');
      }
    });
  });
  const signOut = document.getElementById('signout');
  if (signOut) {
    signOut.addEventListener('click', () => Surge.PostJson('/api/auth/logout').finally(() => window.location.replace('/')));
  }
})();
