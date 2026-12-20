'use strict';

const { CleanShortText } = require('./RequestValidation');

function ValidateJobRoleName(value) {
  const cleaned = CleanShortText(value, 2, 60);
  return cleaned
    ? { ok: true, value: cleaned }
    : { ok: false, error: "Please enter a job role name (2 to 60 characters). Letters, numbers, spaces and . , & / ( ) ' + # - are fine." };
}

module.exports = { ValidateJobRoleName };
