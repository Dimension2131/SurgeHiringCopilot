'use strict';

// A username is 3 to 32 characters: lowercase letters, numbers, dots, dashes and underscores.
const UsernamePattern = /^[a-z0-9._-]{3,32}$/;
// A full name is 2 to 60 characters: letters, spaces, apostrophes, dots and dashes.
const DisplayNamePattern = /^[\p{L}\p{M}][\p{L}\p{M}' .-]{1,59}$/u;
// A short list of passwords that are far too easy to guess.
const CommonPasswords = new Set([
  'password', '12345678', '123456789', 'qwertyuiop', 'password1',
  'iloveyou1', 'letmein123', 'admin1234', '11111111', '00000000',
]);

// These are the rules a new password has to follow. Each rule has the sentence shown to the person and a
// check that says whether a password meets it. The sign-up page repeats these same five rules as a live
// checklist (public/js/register.js), so if I change one list I need to change the other. Changing a
// password later uses the same rules.
const PasswordRequirements = [
  { label: 'Use 8 to 128 characters.', isMet: (password) => password.length >= 8 && password.length <= 128 },
  { label: 'Include at least one letter.', isMet: (password) => /\p{L}/u.test(password) },
  { label: 'Include at least one number.', isMet: (password) => /\p{N}/u.test(password) },
  { label: 'Make it different from your username.', isMet: (password, username) => !username || password.toLowerCase() !== username },
  { label: 'Avoid very common passwords.', isMet: (password) => !CommonPasswords.has(password.toLowerCase()) },
];

// I clean up a username (remove spaces around it and lowercase it) and check it matches the allowed
// format. I return the cleaned username, or null if it is not acceptable. Having one strict format for
// usernames is my first defence against injection: odd characters never get past here.
function NormalizeUsername(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const cleaned = value.trim().toLowerCase();
  return UsernamePattern.test(cleaned) ? cleaned : null;
}

// I check that the password sent to the sign-in route is a non-empty piece of text of a sensible size. I
// deliberately do not judge the password itself; whether it is the right one is the password hash's job.
// This only stops empty, wrongly typed or enormous values from going any further.
function IsLoginPassword(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128;
}

// I return the sentences for every password rule that is not met yet. An empty list means the password
// is fine. I return the specific rules (not just "weak") so the person is told exactly what to fix.
function FindMissingPasswordRequirements(password, username) {
  if (typeof password !== 'string') {
    return PasswordRequirements.map((requirement) => requirement.label);
  }
  return PasswordRequirements
    .filter((requirement) => !requirement.isMet(password, username))
    .map((requirement) => requirement.label);
}

// I check everything on the candidate sign-up form (name, username, password). If something is wrong I
// return a message for each bad field; if everything is fine I return the cleaned values to save. This is
// the real check. The browser's checks are only there to be helpful, because anyone can bypass the
// browser, so the server has to validate again.
function ValidateRegistration(body) {
  const errors = {};
  const username = NormalizeUsername(body.username);
  if (!username) {
    errors.username = 'Usernames need 3 to 32 characters and can only use lowercase letters, numbers, dots, dashes and underscores.';
  }

  let displayName = typeof body.displayName === 'string' ? body.displayName.trim().replace(/\s+/g, ' ') : '';
  if (!DisplayNamePattern.test(displayName)) {
    errors.displayName = 'Please enter your full name (2 to 60 characters). Letters, spaces, apostrophes, dots and dashes are fine.';
    displayName = '';
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address.';

  const missing = FindMissingPasswordRequirements(body.password, username);
  if (missing.length > 0) {
    errors.password = 'Your password still needs a little work. ' + missing.join(' ');
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, values: { username, displayName, password: body.password, email } };
}

module.exports = { NormalizeUsername, IsLoginPassword, FindMissingPasswordRequirements, ValidateRegistration };
