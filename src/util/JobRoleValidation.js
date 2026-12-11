'use strict';

const { CleanShortText } = require('./RequestValidation');

// I check the name typed when adding a job role (2 to 60 characters: letters, numbers and a few punctuation
// marks). I return { ok, value } with the cleaned name, or { ok: false, error } with a message to show. I
// reuse the same short-text rules as the requisition form, so job roles can never contain odd characters.
function ValidateJobRoleName(value) {
  const cleaned = CleanShortText(value, 2, 60);
  return cleaned
    ? { ok: true, value: cleaned }
    : { ok: false, error: "Please enter a job role name (2 to 60 characters). Letters, numbers, spaces and . , & / ( ) ' + # - are fine." };
}

module.exports = { ValidateJobRoleName };
