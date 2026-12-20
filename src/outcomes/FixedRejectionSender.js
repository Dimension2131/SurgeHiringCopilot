'use strict';

const { OutcomeKinds, FixedRejectionMessage, CandidateNamePlaceholder } = require('../config/OutcomeMessageRules');

function CreateFixedRejectionSender({ outcomeStore, messageService }) {
  function SendFixedRejection(applicationId) {
    const recipient = outcomeStore.FindRejectionRecipient(applicationId);
    const subject = FixedRejectionMessage.SUBJECT + recipient.jobTitle;
    const body = FixedRejectionMessage.BODY.split(CandidateNamePlaceholder).join(recipient.candidateName || 'Candidate');
    if (!outcomeStore.RecordSentMessage(applicationId, OutcomeKinds.REJECTED, subject, body, recipient.decidedBy)) return;
    messageService.SendMessage({ userId: recipient.candidateId, subject, body });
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
