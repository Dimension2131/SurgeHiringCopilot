'use strict';

(function SetUpNoAccessPage() {
  const secondsLeftText = document.getElementById('countdown');
  let secondsLeft = 3;

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  function CountDownToWorkspace() {
    secondsLeft -= 1;
    secondsLeftText.textContent = String(Math.max(secondsLeft, 0));
    if (secondsLeft <= 0) {
      window.clearInterval(timer);
      window.location.replace('/app');
    }
  }

  const timer = window.setInterval(CountDownToWorkspace, 1000);
})();
