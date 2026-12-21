'use strict';

const { CanViewScreening } = require('../config/ScreeningPermissions');
const { OutcomeLimits, TemplateLimits, TemplateKinds, TemplateKindLabels, TemplateMessages, CandidateNamePlaceholder } = require('../config/OutcomeMessageRules');

function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function ToPublicTemplate(row) {
  return { id: row.id, name: row.name, kind: row.kind || TemplateKinds.GENERAL, kindLabel: TemplateKindLabels[row.kind || TemplateKinds.GENERAL], subject: row.subject, body: row.body, updatedAt: row.updatedAt };
}

function CreateOutcomeTemplateService({ templateStore, logger }) {
  function ReadTemplateInput(input) {
    const fields = {};
    const body = input || {};
    ['name', 'subject', 'body'].forEach((key) => {
      if (typeof body[key] !== 'string') fields[key] = TemplateMessages.NOT_TEXT;
    });
    if (Object.keys(fields).length > 0) return { fields };
    const kind = body.kind === undefined ? TemplateKinds.GENERAL : body.kind;
    if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(TemplateKinds, kind)) fields.kind = TemplateMessages.KIND_INVALID;
    const values = { name: body.name.trim(), kind, subject: body.subject.trim(), body: body.body.trim() };
    if (values.name.length === 0 || values.name.length > TemplateLimits.NAME_MAX_CHARACTERS) fields.name = TemplateMessages.NAME_REQUIRED;
    if (values.subject.length === 0 || values.subject.length > OutcomeLimits.SUBJECT_MAX_CHARACTERS) fields.subject = 'Write a subject of 150 characters or fewer.';
    if (values.body.length < OutcomeLimits.BODY_MIN_CHARACTERS || values.body.length > OutcomeLimits.BODY_MAX_CHARACTERS) fields.body = 'The message must be between 20 and 3000 characters.';
    return Object.keys(fields).length > 0 ? { fields } : { values };
  }

  function ListTemplates(user) {
    if (!CanViewScreening(user.role)) return Refuse(403, TemplateMessages.NO_ACCESS);
    return {
      ok: true, status: 200, templates: templateStore.ListTemplates().map(ToPublicTemplate),
      limits: { nameMax: TemplateLimits.NAME_MAX_CHARACTERS, subjectMax: OutcomeLimits.SUBJECT_MAX_CHARACTERS, bodyMax: OutcomeLimits.BODY_MAX_CHARACTERS },
      namePlaceholder: CandidateNamePlaceholder,
      kinds: Object.keys(TemplateKinds).map((value) => ({ value, label: TemplateKindLabels[value] })),
    };
  }

  function CreateTemplate(user, input) {
    if (!CanViewScreening(user.role)) return Refuse(403, TemplateMessages.NO_ACCESS);
    const read = ReadTemplateInput(input);
    if (read.fields) return Refuse(400, TemplateMessages.FIX_FIELDS, read.fields);
    const saved = templateStore.CreateTemplate(read.values, user.id);
    if (!saved.ok) return Refuse(409, TemplateMessages.NAME_TAKEN, { name: TemplateMessages.NAME_TAKEN });
    logger.LogInfo('Outcome template ' + saved.id + ' was created by user ' + user.id + '.');
    return { ok: true, status: 201, template: ToPublicTemplate(templateStore.FindById(saved.id)) };
  }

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

  function DeleteTemplate(user, templateId) {
    if (!CanViewScreening(user.role)) return Refuse(403, TemplateMessages.NO_ACCESS);
    if (!IsPositiveInteger(templateId) || !templateStore.DeleteTemplate(templateId)) return Refuse(404, TemplateMessages.NOT_FOUND);
    logger.LogInfo('Outcome template ' + templateId + ' was deleted by user ' + user.id + '.');
    return { ok: true, status: 200 };
  }

  return { ListTemplates, CreateTemplate, UpdateTemplate, DeleteTemplate };
}

module.exports = { CreateOutcomeTemplateService };
