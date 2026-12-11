'use strict';

// I run the password form, which appears on the forced change page and on the profile page. I send the old
// and new password. On the profile page I stay put and say it worked; after a forced change I go home.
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
        // On the profile page I stay put and say it worked; after a forced change I go home.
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
  // I wire up the sign-out button on the pages that have one.
  const signOut = document.getElementById('signout');
  if (signOut) {
    signOut.addEventListener('click', () => Surge.PostJson('/api/auth/logout').finally(() => window.location.replace('/')));
  }
  // I show the email on the profile page, or the username if there is no email yet.
  const email = document.getElementById('profile-email');
  if (email) {
    Surge.GetCurrentUser().then((result) => {
      if (result.status === 200 && result.data && result.data.user) {
        email.textContent = result.data.user.email || result.data.user.username;
      }
    });
  }
})();
