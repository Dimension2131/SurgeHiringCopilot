'use strict';

const { CleanShortText } = require('./RequestValidation');

// Checks the name typed when adding a job role (2 to 60 characters, letters, numbers and a few punctuation
// marks). Returns { ok, value } with the cleaned name, or { ok: false, error } with a message to show.
// It reuses the same short-text rules as the hiring request form, so job roles can never contain odd characters.
function ValidateJobRoleName(value) {
  const cleaned = CleanShortText(value, 2, 60);
  return cleaned
    ? { ok: true, value: cleaned }
    : { ok: false, error: "Please enter a job role name (2 to 60 characters). Letters, numbers, spaces and . , & / ( ) ' + # - are fine." };
}

module.exports = { ValidateJobRoleName };
