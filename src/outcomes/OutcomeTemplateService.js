'use strict';

// I let HR keep reusable outcome message templates: a name, a subject and a message. A template is only text to copy
// into a draft. I never send anything and I never touch an outcome message, so the draft, the send-once rule and the
// status checks all stay exactly as the outcome service has them. The template text follows the same limits as a message
// HR sends, so a template can always be applied and sent as it is.
const { CanViewScreening } = require('../config/ScreeningPermissions');
const { OutcomeLimits, TemplateLimits, TemplateMessages, CandidateNamePlaceholder } = require('../config/OutcomeMessageRules');

// I say whether a value is a whole number above zero. I use it for every id that arrives from a browser.
function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

// I use one response shape for the expected failures, the same as the outcome service.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

// I give the browser a template without the internal ids of who changed it.
function ToPublicTemplate(row) {
  return { id: row.id, name: row.name, subject: row.subject, body: row.body, updatedAt: row.updatedAt };
}

function CreateOutcomeTemplateService({ templateStore, logger }) {
  // I check what HR typed and say which field is wrong. On success I return the trimmed values.
  function ReadTemplateInput(input) {
    const fields = {};
    const body = input || {};
    ['name', 'subject', 'body'].forEach((key) => {
      if (typeof body[key] !== 'string') fields[key] = TemplateMessages.NOT_TEXT;
    });
    if (Object.keys(fields).length > 0) return { fields };
    const values = { name: body.name.trim(), subject: body.subject.trim(), body: body.body.trim() };
    if (values.name.length === 0 || values.name.length > TemplateLimits.NAME_MAX_CHARACTERS) fields.name = TemplateMessages.NAME_REQUIRED;
    if (values.subject.length === 0 || values.subject.length > OutcomeLimits.SUBJECT_MAX_CHARACTERS) fields.subject = 'Write a subject of 150 characters or fewer.';
    if (values.body.length < OutcomeLimits.BODY_MIN_CHARACTERS || values.body.length > OutcomeLimits.BODY_MAX_CHARACTERS) fields.body = 'The message must be between 20 and 3000 characters.';
    return Object.keys(fields).length > 0 ? { fields } : { values };
  }

  // I list every template for HR.
  function ListTemplates(user) {
    if (!CanViewScreening(user.role)) return Refuse(403, TemplateMessages.NO_ACCESS);
    return {
      ok: true, status: 200, templates: templateStore.ListTemplates().map(ToPublicTemplate),
      limits: { nameMax: TemplateLimits.NAME_MAX_CHARACTERS, subjectMax: OutcomeLimits.SUBJECT_MAX_CHARACTERS, bodyMax: OutcomeLimits.BODY_MAX_CHARACTERS },
      namePlaceholder: CandidateNamePlaceholder,
    };
  }

  // I save a new template. Names are unique, ignoring capital letters.
  function CreateTemplate(user, input) {
    if (!CanViewScreening(user.role)) return Refuse(403, TemplateMessages.NO_ACCESS);
    const read = ReadTemplateInput(input);
    if (read.fields) return Refuse(400, TemplateMessages.FIX_FIELDS, read.fields);
    const saved = templateStore.CreateTemplate(read.values, user.id);
    if (!saved.ok) return Refuse(409, TemplateMessages.NAME_TAKEN, { name: TemplateMessages.NAME_TAKEN });
    logger.LogInfo('Outcome template ' + saved.id + ' was created by user ' + user.id + '.');
    return { ok: true, status: 201, template: ToPublicTemplate(templateStore.FindById(saved.id)) };
  }

  // I change a template's name, subject and message.
  function UpdateTemplate(user, templateId, input) {
    if (!CanViewScreening(user.role)) return Refuse(403, TemplateMessages.NO_ACCESS);
    if (!IsPositiveInteger(templateId) || !templateStore.FindById(templateId)) return Refuse(404, TemplateMessages.NOT_FOUND);
    const read = ReadTemplateInput(input);
    if (read.fields) return Refuse(400, TemplateMessages.FIX_FIELDS, read.fields);
    const saved = templateStore.UpdateTemplate(templateId, read.values, user.id);
    if (!saved.ok && saved.reason === 'duplicate') return Refuse(409, TemplateMessages.NAME_TAKEN, { name: TemplateMessages.NAME_TAKEN });
    if (!saved.ok) return Refuse(404, TemplateMessages.NOT_FOUND);
    logger.LogInfo('Outcome template ' + templateId + ' was changed by user ' + user.id + '.');
    return { ok: true, status: 200, template: ToPublicTemplate(templateStore.FindById(templateId)) };
  }

  // I delete a template. Drafts already filled from it keep their text.
  function DeleteTemplate(user, templateId) {
    if (!CanViewScreening(user.role)) return Refuse(403, TemplateMessages.NO_ACCESS);
    if (!IsPositiveInteger(templateId) || !templateStore.DeleteTemplate(templateId)) return Refuse(404, TemplateMessages.NOT_FOUND);
    logger.LogInfo('Outcome template ' + templateId + ' was deleted by user ' + user.id + '.');
    return { ok: true, status: 200 };
  }

  return { ListTemplates, CreateTemplate, UpdateTemplate, DeleteTemplate };
}

module.exports = { CreateOutcomeTemplateService };
