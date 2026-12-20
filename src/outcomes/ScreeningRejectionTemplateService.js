'use strict';

const { CanViewScreening } = require('../config/ScreeningPermissions');
const { OutcomeLimits, CandidateNamePlaceholder, JobTitlePlaceholder, OutcomeMessages, FixedRejectionMessage } = require('../config/OutcomeMessageRules');

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function ToPublicTemplate(template) {
  return { subject: template.subject || template.SUBJECT, body: template.body || template.BODY, updatedAt: template.updatedAt || null, isCustomised: Boolean(template.updatedBy) };
}

function CreateScreeningRejectionTemplateService({ templateStore, logger }) {
  function ListTemplate(user) {
    if (!CanViewScreening(user.role)) return Refuse(403, OutcomeMessages.NO_ACCESS);
    const template = templateStore.GetTemplate() || FixedRejectionMessage;
    return {
      ok: true,
      status: 200,
      template: ToPublicTemplate(template),
      limits: { subjectMax: OutcomeLimits.SUBJECT_MAX_CHARACTERS, bodyMin: OutcomeLimits.BODY_MIN_CHARACTERS, bodyMax: OutcomeLimits.BODY_MAX_CHARACTERS },
      candidateNamePlaceholder: CandidateNamePlaceholder,
      jobTitlePlaceholder: JobTitlePlaceholder,
    };
  }

  function SaveTemplate(user, input) {
    if (!CanViewScreening(user.role)) return Refuse(403, OutcomeMessages.NO_ACCESS);
    const body = input || {};
    const fields = {};
    if (typeof body.subject !== 'string') fields.subject = OutcomeMessages.NOT_TEXT;
    if (typeof body.body !== 'string') fields.body = OutcomeMessages.NOT_TEXT;
    if (Object.keys(fields).length) return Refuse(400, OutcomeMessages.FIX_FIELDS, fields);

    const values = { subject: body.subject.trim(), body: body.body.trim() };
    if (!values.subject || values.subject.length > OutcomeLimits.SUBJECT_MAX_CHARACTERS) fields.subject = OutcomeMessages.SUBJECT_REQUIRED;
    if (values.body.length < OutcomeLimits.BODY_MIN_CHARACTERS || values.body.length > OutcomeLimits.BODY_MAX_CHARACTERS) fields.body = OutcomeMessages.BODY_LENGTH;
    if (Object.keys(fields).length) return Refuse(400, OutcomeMessages.FIX_FIELDS, fields);

    if (!templateStore.SaveTemplate(values, user.id)) return Refuse(500, 'The screening rejection message could not be saved. Please try again.');
    logger.LogInfo('The screening rejection message template was changed by user ' + user.id + '.');
    return { ok: true, status: 200, template: ToPublicTemplate(templateStore.GetTemplate()) };
  }

  return { ListTemplate, SaveTemplate };
}

module.exports = { CreateScreeningRejectionTemplateService };
