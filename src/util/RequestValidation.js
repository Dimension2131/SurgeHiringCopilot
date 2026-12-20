'use strict';

const { ReasonLabels, SeniorityLabels, WorkArrangementLabels, IsKnownChoice } = require('../config/RequestWorkflow');

const ControlCharacters = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const ShortTextPattern = /^[\p{L}\p{N}][\p{L}\p{N} .,&/()'+#-]*$/u;
const DatePattern = /^\d{4}-\d{2}-\d{2}$/;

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

function TodayAsText() {
  return new Date().toISOString().slice(0, 10);
}

function AddDaysToDate(text, days) {
  const date = new Date(text + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function IsRealDate(text) {
  if (typeof text !== 'string' || !DatePattern.test(text)) {
    return false;
  }
  const date = new Date(text + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

function ParseRequestId(value) {
  if (typeof value !== 'string' || !/^[0-9]{1,9}$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return id > 0 ? id : null;
}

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

function ValidateJobDescription(value) {
  const cleaned = CleanLongText(value, 50, 4000);
  return cleaned
    ? { ok: true, value: cleaned }
    : { ok: false, error: 'Please write between 50 and 4000 characters so there is enough detail to work with.' };
}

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

  const templateId = ParseRequestId(typeof body.templateId === 'number' ? String(body.templateId) : body.templateId);
  if (templateId === null) {
    errors.templateId = 'Please choose an interview template.';
  }

  const jobRoleId = ParseRequestId(typeof body.jobRoleId === 'number' ? String(body.jobRoleId) : body.jobRoleId);
  if (jobRoleId === null) {
    errors.jobRoleId = 'Please choose a job role.';
  }

  if (!IsKnownChoice(WorkArrangementLabels, body.workArrangement)) {
    errors.workArrangement = 'Please choose on-site, hybrid or remote.';
  }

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
