'use strict';

const { CommonPasswords } = require('../config/CommonPasswords');

const UsernamePattern = /^[a-z0-9._-]{3,32}$/;
const DisplayNamePattern = /^[\p{L}\p{M}][\p{L}\p{M}' .-]{1,59}$/u;
const PasswordRequirements = [
  { label: 'Use 8 to 128 characters.', isMet: (password) => password.length >= 8 && password.length <= 128 },
  { label: 'Include at least one letter.', isMet: (password) => /\p{L}/u.test(password) },
  { label: 'Include at least one number.', isMet: (password) => /\p{N}/u.test(password) },
  { label: 'Make it different from your username.', isMet: (password, username) => !username || password.toLowerCase() !== username },
  { label: 'Avoid very common passwords.', isMet: (password) => !CommonPasswords.has(password.toLowerCase()) },
];

function NormalizeUsername(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const cleaned = value.trim().toLowerCase();
  return UsernamePattern.test(cleaned) ? cleaned : null;
}

function IsLoginPassword(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128;
}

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

function ReadDisplayName(value) {
  const cleaned = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return DisplayNamePattern.test(cleaned) ? cleaned : null;
}

function ReadEmailAddress(value) {
  const cleaned = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return cleaned.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned) ? cleaned : null;
}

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
