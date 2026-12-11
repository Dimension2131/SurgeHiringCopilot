'use strict';

// I wire up the candidate sign-up page: the form, the live password checklist, the "passwords match" check
// and the server's error messages. It runs as soon as the page loads.
(function SetUpRegisterPage() {
  const form = document.getElementById('register-form');
  const submitButton = document.getElementById('submit');
  const errorBox = document.getElementById('form-error');
  const fields = ['displayName', 'email', 'username', 'password', 'confirm'];

  const inputs = {};
  const messages = {};
  fields.forEach((name) => {
    inputs[name] = document.getElementById(name);
    messages[name] = document.getElementById(name + '-error');
  });
  const checklistItems = Array.from(document.querySelectorAll('#password-requirements li'));

  // These five checks copy the password rules in src/util/InputValidation.js, so the checklist can tick
  // them off while the person types. The server checks again when the form is sent, because the
  // browser can be bypassed. If I change the rules in one place I need to change them in the other.
  const CommonPasswords = ['password', '12345678', '123456789', 'qwertyuiop', 'password1',
    'iloveyou1', 'letmein123', 'admin1234', '11111111', '00000000'];
  const PasswordRequirements = {
    length: (password) => password.length >= 8 && password.length <= 128,
    letter: (password) => /\p{L}/u.test(password),
    number: (password) => /\p{N}/u.test(password),
    username: (password, username) => !username || password.toLowerCase() !== username.trim().toLowerCase(),
    common: (password) => !CommonPasswords.includes(password.toLowerCase()),
  };

  Surge.SetUpPasswordToggle(document.getElementById('toggle-password'), [inputs.password, inputs.confirm]);
  Surge.SetUpEnterToAdvance(form);
  Surge.SetUpBackButtonProtection({ signedInPage: false });

  // I tick off each line of the checklist that the current password already satisfies, and I update the hidden
  // text for screen readers. This is what tells the person exactly what is still missing, instead of one vague
  // error. An empty password shows nothing ticked.
  function UpdatePasswordChecklist() {
    const password = inputs.password.value;
    checklistItems.forEach((item) => {
      const check = PasswordRequirements[item.dataset.requirement];
      const met = password.length > 0 && check(password, inputs.username.value);
      item.classList.toggle('met', met);
      item.querySelector('.requirement-state').textContent = met ? 'Done.' : 'Not yet.';
    });
  }

  // I compare the two password boxes while the person types in the second one, and tell them straight away if
  // they do not match yet, so they do not have to submit to find out.
  function UpdateConfirmMatch() {
    if (inputs.confirm.value === '' || inputs.confirm.value === inputs.password.value) {
      Surge.HideText(messages.confirm);
      inputs.confirm.removeAttribute('aria-invalid');
    } else {
      Surge.ShowText(messages.confirm, "The two passwords don't match yet.");
      inputs.confirm.setAttribute('aria-invalid', 'true');
    }
  }

  // Removes the red error under one field. I call it as soon as the person edits that field, so an old
  // error never stays on screen after they have started fixing the problem.
  function ClearFieldError(name) {
    Surge.HideText(messages[name]);
    inputs[name].removeAttribute('aria-invalid');
  }

  // Clears the summary error and every field error. I call it at the start of each submit so only
  // fresh problems are shown.
  function ClearErrors() {
    Surge.HideText(errorBox);
    fields.forEach(ClearFieldError);
  }

  // I show the server's message under each field that has a problem and move the cursor to the first one, so
  // the person knows where to start fixing things.
  function ShowFieldErrors(errors) {
    let firstInvalid = null;
    fields.forEach((name) => {
      if (errors[name]) {
        Surge.ShowText(messages[name], errors[name]);
        inputs[name].setAttribute('aria-invalid', 'true');
        firstInvalid = firstInvalid || inputs[name];
      }
    });
    if (firstInvalid) {
      firstInvalid.focus();
    }
  }

  // I run this when the form is submitted: I make sure the two passwords match, send the details to the
  // server and either move to the sign-in page or show what needs fixing. The button is disabled while waiting
  // so a double click cannot create two accounts.
  async function SubmitRegistration(event) {
    event.preventDefault();
    ClearErrors();

    if (inputs.password.value !== inputs.confirm.value) {
      ShowFieldErrors({ confirm: "The two passwords don't match yet." });
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = 'Creating your account...';
    try {
      const result = await Surge.PostJson('/api/auth/register', {
        displayName: inputs.displayName.value,
        username: inputs.username.value,
        email: inputs.email.value,
        password: inputs.password.value,
      });
      if (result.status === 201) {
        form.reset();
        window.location.assign('/?registered=1' + (result.data.emailSent ? '' : '&email=off'));
        return;
      }
      if (result.data && result.data.fields) {
        ShowFieldErrors(result.data.fields);
      } else if (result.status === 429) {
        Surge.ShowText(errorBox, 'Too many accounts have been created from this connection. Please try again later.');
      } else {
        Surge.ShowText(errorBox, 'Something went wrong on our side. Please try again in a moment.');
      }
    } catch (error) {
      Surge.ShowText(errorBox, "We couldn't reach the server. Please check your connection and try again.");
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = 'Create account';
    }
  }

  inputs.password.addEventListener('input', () => {
    ClearFieldError('password');
    UpdatePasswordChecklist();
    UpdateConfirmMatch();
  });
  inputs.username.addEventListener('input', () => {
    ClearFieldError('username');
    UpdatePasswordChecklist();
  });
  inputs.displayName.addEventListener('input', () => ClearFieldError('displayName'));
  inputs.confirm.addEventListener('input', UpdateConfirmMatch);
  form.addEventListener('submit', SubmitRegistration);
})();
