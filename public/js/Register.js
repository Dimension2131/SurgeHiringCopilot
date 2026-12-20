'use strict';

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

  const PasswordRequirements = {
    length: (password) => password.length >= 8 && password.length <= 128,
    letter: (password) => /\p{L}/u.test(password),
    number: (password) => /\p{N}/u.test(password),
    username: (password, username) => !username || password.toLowerCase() !== username.trim().toLowerCase(),
  };

  Surge.SetUpPasswordToggle(document.getElementById('toggle-password'), [inputs.password, inputs.confirm]);
  Surge.SetUpEnterToAdvance(form);
  Surge.SetUpBackButtonProtection({ signedInPage: false });

  function UpdatePasswordChecklist() {
    const password = inputs.password.value;
    checklistItems.forEach((item) => {
      const check = PasswordRequirements[item.dataset.requirement];
      const met = password.length > 0 && check(password, inputs.username.value);
      item.classList.toggle('met', met);
      item.querySelector('.requirement-state').textContent = met ? 'Done.' : 'Not yet.';
    });
  }

  function UpdateConfirmMatch() {
    if (inputs.confirm.value === '' || inputs.confirm.value === inputs.password.value) {
      Surge.HideText(messages.confirm);
      inputs.confirm.removeAttribute('aria-invalid');
    } else {
      Surge.ShowText(messages.confirm, "The two passwords don't match yet.");
      inputs.confirm.setAttribute('aria-invalid', 'true');
    }
  }

  function ClearFieldError(name) {
    Surge.HideText(messages[name]);
    inputs[name].removeAttribute('aria-invalid');
  }

  function ClearErrors() {
    Surge.HideText(errorBox);
    fields.forEach(ClearFieldError);
  }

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
