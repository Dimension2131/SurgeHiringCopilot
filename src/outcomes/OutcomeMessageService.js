'use strict';

// I let HR read the AI-drafted outcome messages that are waiting, edit one and send it. Sending is the moment the
// candidate is told: I save the in-app message first (the email copy follows and can fail without blocking it), then
// mark the message sent and release the decision, all as one unit. Nothing reaches a candidate before this.
const { AnonymousLabelPrefix } = require('../applications/ScreeningService');
const { CanViewScreening } = require('../config/ScreeningPermissions');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');
const { OutcomeKinds, OutcomeStatuses, OutcomeLimits, OutcomeKindLabels, OutcomeMessages, CandidateNamePlaceholder } = require('../config/OutcomeMessageRules');

// I say whether a value is a whole number above zero. I use it for every id that arrives from a browser.
function IsPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

// I use one response shape for the expected failures.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

// I swap every name marker for the candidate's name. Only this function ever puts the name into a message.
function FillCandidateName(text, candidateName) {
  return text.split(CandidateNamePlaceholder).join(candidateName || 'Candidate');
}

// I stand in for the closing step where a caller does not use it, so the older callers keep working.
const NoVacancyClosure = Object.freeze({ CloseVacancyIfFilled() {} });

function CreateOutcomeMessageService({ outcomeStore, messageService, logger, onOutcomeQueued = () => {}, vacancyClosure = NoVacancyClosure, operationProgressService = null }) {
  // I check the text HR wants to send and say which field is wrong.
  function FindMessageProblems(body) {
    const fields = {};
    if (typeof body.subject !== 'string' || typeof body.body !== 'string') {
      if (typeof body.subject !== 'string') fields.subject = OutcomeMessages.NOT_TEXT;
      if (typeof body.body !== 'string') fields.body = OutcomeMessages.NOT_TEXT;
      return fields;
    }
    const subjectLength = body.subject.trim().length;
    const bodyLength = body.body.trim().length;
    if (subjectLength === 0 || subjectLength > OutcomeLimits.SUBJECT_MAX_CHARACTERS) fields.subject = OutcomeMessages.SUBJECT_REQUIRED;
    if (bodyLength < OutcomeLimits.BODY_MIN_CHARACTERS || bodyLength > OutcomeLimits.BODY_MAX_CHARACTERS) fields.body = OutcomeMessages.BODY_LENGTH;
    return fields;
  }

  // I list what is waiting for HR. Each row has the neutral label only, never the candidate's name.
  function ListWaitingMessages(user) {
    if (!CanViewScreening(user.role)) return Refuse(403, OutcomeMessages.NO_ACCESS);
    const messages = outcomeStore.ListUnsentMessages().map((row) => ({
      id: row.id, label: AnonymousLabelPrefix + row.applicationId, jobTitle: row.jobTitle,
      outcome: row.outcome, outcomeLabel: OutcomeKindLabels[row.outcome], status: row.status,
      canSend: row.status === OutcomeStatuses.DRAFT, canRetry: row.status === OutcomeStatuses.FAILED,
      subject: row.subject || '', body: row.body || '', errorMessage: row.status === OutcomeStatuses.FAILED ? row.errorMessage : null,
    }));
    return { ok: true, status: 200, messages, limits: { subjectMax: OutcomeLimits.SUBJECT_MAX_CHARACTERS, bodyMax: OutcomeLimits.BODY_MAX_CHARACTERS }, namePlaceholder: CandidateNamePlaceholder };
  }

  // I send one message with the text HR edited. The in-app message is saved inside the same unit as the "sent" mark and
  // the release, so the candidate's label and the message change together, and a second click finds nothing to send.
  function SendOutcomeMessage(user, messageId, body) {
    if (!CanViewScreening(user.role)) return Refuse(403, OutcomeMessages.NO_ACCESS);
    const input = body || {};
    const fields = FindMessageProblems(input);
    if (Object.keys(fields).length > 0) return Refuse(400, OutcomeMessages.FIX_FIELDS, fields);

    // If this send fills the vacancy, closing messages are queued inside the unit; I wake the worker after it commits.
    let closingQueuedMessages = 0;
    const result = outcomeStore.RunAsOneUnit(() => {
      const target = IsPositiveInteger(messageId) ? outcomeStore.FindForSend(messageId) : undefined;
      if (!target) return Refuse(404, OutcomeMessages.NOT_FOUND);
      if (target.status !== OutcomeStatuses.DRAFT) return Refuse(409, OutcomeMessages.NOT_A_DRAFT);
      const isFinalStage = target.applicationStatus === ApplicationStatuses.HIRED || target.applicationStatus === ApplicationStatuses.NOT_SELECTED;
      if (!isFinalStage) return Refuse(409, OutcomeMessages.OUTCOME_CHANGED);

      const subject = input.subject.trim();
      const text = FillCandidateName(input.body.trim(), target.candidateName);
      if (!outcomeStore.MarkSent(target.id, user.id, subject, text)) return Refuse(409, OutcomeMessages.NOT_A_DRAFT);
      outcomeStore.ReleaseDecision(target.applicationId);
      // A sent hire may fill the last position. The closing is inside this same unit, so a failure undoes the send too.
      if (target.outcome === OutcomeKinds.HIRE) {
        const closing = vacancyClosure.CloseVacancyIfFilled(target.requestId, target.positions, user.id);
        closingQueuedMessages = (closing && closing.queuedMessages) || 0;
      }
      // The in-app message is saved first inside SendMessage; the email copy starts afterwards and its failure is only logged.
      messageService.SendMessage({ userId: target.candidateId, subject, body: text });
      logger.LogInfo('Outcome message ' + target.id + ' for application ' + target.applicationId + ' was sent by user ' + user.id + '.');
      return { ok: true, status: 200 };
    });
    if (result.ok && closingQueuedMessages > 0) onOutcomeQueued();
    return result;
  }

  // I let HR ask for a new draft when the AI could not write one.
  function RetryOutcomeDraft(user, messageId) {
    if (!CanViewScreening(user.role)) return Refuse(403, OutcomeMessages.NO_ACCESS);
    if (!IsPositiveInteger(messageId) || !outcomeStore.FindForSend(messageId)) return Refuse(404, OutcomeMessages.NOT_FOUND);
    if (!outcomeStore.RequeueFailedDraft(messageId, user.id)) return Refuse(409, OutcomeMessages.NOT_FAILED);
    try {
      if (operationProgressService) operationProgressService.Create({ operationType: 'OUTCOME_DRAFT', subjectType: 'OUTCOME_JOB', subjectId: messageId, ownerId: user.id });
    } catch (error) { logger.LogWarn('Outcome-draft progress could not be created: ' + error.name); }
    onOutcomeQueued();
    return { ok: true, status: 200 };
  }

  return { ListWaitingMessages, SendOutcomeMessage, RetryOutcomeDraft };
}

module.exports = { CreateOutcomeMessageService };
