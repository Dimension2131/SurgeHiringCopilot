'use strict';

const { ReasonLabels, SeniorityLabels, WorkArrangementLabels, IsKnownChoice } = require('../config/RequestWorkflow');

// Control characters (other than new lines and tabs) have no place in text people type, and they can be
// used to mess with logs or displays, so I reject them.
const ControlCharacters = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
// A short text starts with a letter or number and then allows letters, numbers, spaces and . , & / ( ) ' + # -
const ShortTextPattern = /^[\p{L}\p{N}][\p{L}\p{N} .,&/()'+#-]*$/u;
// A date must have the shape YYYY-MM-DD. IsRealDate below also checks that it is a real day.
const DatePattern = /^\d{4}-\d{2}-\d{2}$/;

// I clean up a short single-line text field (like the job title) and check its length and characters. I
// return the cleaned text or null. Allowing only letters, numbers and a few punctuation marks keeps odd
// input out of the database and off the screen.
function CleanShortText(value, min, max) {
  if (typeof value !== 'string') {
    return null;
  }
  const cleaned = value.trim().replace(/\s+/g, ' ');
  if (cleaned.length < min || cleaned.length > max || !ShortTextPattern.test(cleaned)) {
    return null;
  }
  return cleaned;
}

// I clean up a longer multi-line text (the job description or a note): I turn Windows line endings into
// plain ones, trim the ends and check the length. I return the cleaned text or null.
function CleanLongText(value, min, max) {
  if (typeof value !== 'string') {
    return null;
  }
  const cleaned = value.replace(/\r\n?/g, '\n').trim();
  if (cleaned.length < min || cleaned.length > max || ControlCharacters.test(cleaned)) {
    return null;
  }
  return cleaned;
}

// I give today's date as YYYY-MM-DD (in UTC), which I use to make sure a start date is not in the past.
function TodayAsText() {
  return new Date().toISOString().slice(0, 10);
}

// I add a number of days to a YYYY-MM-DD date and return the new date in the same format.
function AddDaysToDate(text, days) {
  const date = new Date(text + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// I check that a text is a real calendar date in YYYY-MM-DD form. "2026-02-31" has the right shape but is
// not a real day, so I also convert it and see whether I get the same text back.
function IsRealDate(text) {
  if (typeof text !== 'string' || !DatePattern.test(text)) {
    return false;
  }
  const date = new Date(text + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

// I turn the id from the web address (/api/requests/12) into a number, or null if it is not a plain
// positive whole number. Anything else is treated as "no such requisition". I use it for job role and
// template ids too.
function ParseRequestId(value) {
  if (typeof value !== 'string' || !/^[0-9]{1,9}$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return id > 0 ? id : null;
}

// I check the optional note that goes with an action (an edit, a send-back, a proceed or a withdrawal).
// When "isRequired" is true an empty note is an error. I return { ok, value } or { ok: false, error }.
function ValidateComment(value, isRequired) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return isRequired
      ? { ok: false, error: 'Please add a short note explaining your decision so the Project Leader knows what happens next.' }
      : { ok: true, value: null };
  }
  const cleaned = CleanLongText(value, 1, 500);
  return cleaned
    ? { ok: true, value: cleaned }
    : { ok: false, error: 'Notes can be up to 500 characters.' };
}

// I check that the job description is long enough to be useful, and not too long.
function ValidateJobDescription(value) {
  const cleaned = CleanLongText(value, 50, 4000);
  return cleaned
    ? { ok: true, value: cleaned }
    : { ok: false, error: 'Please write between 50 and 4000 characters so there is enough detail to work with.' };
}

// I check the whole job requisition form. If anything is wrong I return a friendly message per field;
// otherwise I return the cleaned values ready to save. This is the real check, because anyone can bypass
// the browser, so the server never trusts what the form sent.
function ValidateHiringRequest(body) {
  const errors = {};

  const jobTitle = CleanShortText(body.jobTitle, 3, 80);
  if (!jobTitle) {
    errors.jobTitle = "Please enter the job title, like Backend Developer (3 to 80 characters). Letters, numbers, spaces and . , & / ( ) ' + # - are fine.";
  }

  let positions = NaN;
  if (typeof body.positions === 'number') {
    positions = body.positions;
  } else if (typeof body.positions === 'string' && /^[0-9]{1,2}$/.test(body.positions.trim())) {
    positions = Number(body.positions.trim());
  }
  if (!Number.isInteger(positions) || positions < 1 || positions > 50) {
    errors.positions = 'Please enter how many people you need, from 1 to 50.';
  }

  if (!IsKnownChoice(ReasonLabels, body.reason)) {
    errors.reason = 'Please choose why you need this hire.';
  }
  if (!IsKnownChoice(SeniorityLabels, body.seniority)) {
    errors.seniority = 'Please choose a seniority level.';
  }

  // The template arrives as a number or a numeric string (a dropdown gives text). The service checks that
  // it is a real, active template; here I only make sure it is a plain positive whole number.
  const templateId = ParseRequestId(typeof body.templateId === 'number' ? String(body.templateId) : body.templateId);
  if (templateId === null) {
    errors.templateId = 'Please choose an interview template.';
  }

  // The job role works the same way: a number from a dropdown, checked against the real list by the service.
  const jobRoleId = ParseRequestId(typeof body.jobRoleId === 'number' ? String(body.jobRoleId) : body.jobRoleId);
  if (jobRoleId === null) {
    errors.jobRoleId = 'Please choose a job role.';
  }

  if (!IsKnownChoice(WorkArrangementLabels, body.workArrangement)) {
    errors.workArrangement = 'Please choose on-site, hybrid or remote.';
  }

  // The hiring manager is optional. Empty means "me, the Project Leader". A number is somebody the Project
  // Leader named; the service checks that person really is an active hiring manager.
  let hiringManagerId = null;
  if (body.hiringManagerId !== undefined && body.hiringManagerId !== null && body.hiringManagerId !== '') {
    hiringManagerId = ParseRequestId(typeof body.hiringManagerId === 'number' ? String(body.hiringManagerId) : body.hiringManagerId);
    if (hiringManagerId === null) {
      errors.hiringManagerId = 'Please choose a hiring manager from the list.';
    }
  }

  const location = CleanShortText(body.location, 2, 80);
  if (!location) {
    errors.location = 'Please enter the city or office where the person will work, for example "Colombo" (2 to 80 characters).';
  }

  const today = TodayAsText();
  if (!IsRealDate(body.targetStartDate) || body.targetStartDate < today || body.targetStartDate > AddDaysToDate(today, 730)) {
    errors.targetStartDate = 'Please pick a start date from today up to two years from now.';
  }

  const description = ValidateJobDescription(body.jobDescription);
  if (!description.ok) {
    errors.jobDescription = description.error;
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    values: {
      jobTitle,
      positions,
      reason: body.reason,
      seniority: body.seniority,
      jobRoleId,
      templateId,
      hiringManagerId,
      workArrangement: body.workArrangement,
      location,
      targetStartDate: body.targetStartDate,
      jobDescription: description.value,
    },
  };
}

module.exports = { CleanShortText, ParseRequestId, ValidateComment, ValidateJobDescription, ValidateHiringRequest };
