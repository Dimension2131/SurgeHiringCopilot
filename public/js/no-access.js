'use strict';

// I wire up the "no access" page. It counts down from 3 and then sends the person back to their workspace, so
// nobody is left looking at a dead end. It runs as soon as the page loads.
(function SetUpNoAccessPage() {
  const secondsLeftText = document.getElementById('countdown');
  let secondsLeft = 3;

  Surge.SetUpBackButtonProtection({ signedInPage: true });

  // I run this once a second: I show the new number and, at zero, go to the workspace. I use "replace" instead
  // of a normal link so this warning page does not stay in the Back button's history (otherwise Back would
  // just bounce the person to this page again).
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
