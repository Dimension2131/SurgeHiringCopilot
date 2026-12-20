'use strict';

const { OutcomeKinds, FixedRejectionMessage, CandidateNamePlaceholder, JobTitlePlaceholder } = require('../config/OutcomeMessageRules');

function ReplaceMessagePlaceholders(value, recipient) {
  return String(value)
    .split(CandidateNamePlaceholder).join(recipient.candidateName || 'Candidate')
    .split(JobTitlePlaceholder).join(recipient.jobTitle || 'the role');
}

function CreateFixedRejectionSender({ outcomeStore, messageService, templateStore = { GetTemplate: () => FixedRejectionMessage } }) {
  function SendFixedRejection(applicationId) {
    const recipient = outcomeStore.FindRejectionRecipient(applicationId);
    if (!recipient) return false;
    const template = templateStore.GetTemplate() || FixedRejectionMessage;
    const subject = ReplaceMessagePlaceholders(template.subject || FixedRejectionMessage.SUBJECT, recipient);
    const body = ReplaceMessagePlaceholders(template.body || FixedRejectionMessage.BODY, recipient);
    if (!outcomeStore.RecordSentMessage(applicationId, OutcomeKinds.REJECTED, subject, body, recipient.decidedBy)) return false;
    messageService.SendMessage({ userId: recipient.candidateId, subject, body });
    return true;
  }

  function SendHeldRejections(requestId) {
    const applicationIds = outcomeStore.ListHeldRejections(requestId);
    applicationIds.forEach((applicationId) => {
      outcomeStore.EndHeldRejection(applicationId);
      SendFixedRejection(applicationId);
    });
    return applicationIds.length;
  }

  function SendStrandedHeldRejections() {
    return outcomeStore.RunAsOneUnit(() => ({ ok: true, count: SendHeldRejections() })).count;
  }

  return { SendFixedRejection, SendHeldRejections, SendStrandedHeldRejections };
}

module.exports = { CreateFixedRejectionSender };
