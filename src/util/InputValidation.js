'use strict';

const { CommonPasswords } = require('../config/CommonPasswords');

// A username is 3 to 32 characters: lowercase letters, numbers, dots, dashes and underscores.
const UsernamePattern = /^[a-z0-9._-]{3,32}$/;
// A full name is 2 to 60 characters: letters, spaces, apostrophes, dots and dashes.
const DisplayNamePattern = /^[\p{L}\p{M}][\p{L}\p{M}' .-]{1,59}$/u;
// These are the rules a new password has to follow. Each rule has the sentence shown to the person and a
// check that says whether a password meets it. The sign-up page repeats the first four as a live checklist
// (public/js/Register.js); the common-password list stays on the server. Sign-up, changing a password and
// resetting one all use these rules.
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

const DisplayNameMessage = 'Please enter your full name (2 to 60 characters). Letters, spaces, apostrophes, dots and dashes are fine.';
const EmailAddressMessage = 'Enter a valid email address.';

// I tidy a full name and return it, or null if it is not acceptable.
function ReadDisplayName(value) {
  const cleaned = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return DisplayNamePattern.test(cleaned) ? cleaned : null;
}

// I tidy an email address and return it in lower case, or null if it does not look like one.
function ReadEmailAddress(value) {
  const cleaned = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return cleaned.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned) ? cleaned : null;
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

  const displayName = ReadDisplayName(body.displayName);
  if (!displayName) errors.displayName = DisplayNameMessage;

  const email = ReadEmailAddress(body.email);
  if (!email) errors.email = EmailAddressMessage;

  const missing = FindMissingPasswordRequirements(body.password, username);
  if (missing.length > 0) {
    errors.password = 'Your password still needs a little work. ' + missing.join(' ');
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, values: { username, displayName, password: body.password, email } };
}

module.exports = {
  NormalizeUsername, IsLoginPassword, FindMissingPasswordRequirements, ValidateRegistration,
  ReadDisplayName, ReadEmailAddress, DisplayNameMessage, EmailAddressMessage,
};
