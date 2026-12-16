'use strict';

// I send the fixed rejection message. There is no AI draft and no HR step: the Project Lead's decision (or the closing
// of the vacancy, for a held one) is what sends it.
const { OutcomeKinds, FixedRejectionMessage, CandidateNamePlaceholder } = require('../config/OutcomeMessageRules');

function CreateFixedRejectionSender({ outcomeStore, messageService }) {
  // I must be called inside the unit that rejects the application, so the stage and the message are saved together.
  function SendFixedRejection(applicationId) {
    const recipient = outcomeStore.FindRejectionRecipient(applicationId);
    const subject = FixedRejectionMessage.SUBJECT + recipient.jobTitle;
    const body = FixedRejectionMessage.BODY.split(CandidateNamePlaceholder).join(recipient.candidateName || 'Candidate');
    if (!outcomeStore.RecordSentMessage(applicationId, OutcomeKinds.REJECTED, subject, body, recipient.decidedBy)) return;
    messageService.SendMessage({ userId: recipient.candidateId, subject, body });
  }

  // I send every held rejection on a closed vacancy, and say how many.
  function SendHeldRejections(requestId) {
    const applicationIds = outcomeStore.ListHeldRejections(requestId);
    applicationIds.forEach((applicationId) => {
      outcomeStore.EndHeldRejection(applicationId);
      SendFixedRejection(applicationId);
    });
    return applicationIds.length;
  }

  // I cover held rejections left behind if closing a vacancy failed part way. The server calls me when it starts.
  function SendStrandedHeldRejections() {
    return outcomeStore.RunAsOneUnit(() => ({ ok: true, count: SendHeldRejections() })).count;
  }

  return { SendFixedRejection, SendHeldRejections, SendStrandedHeldRejections };
}

module.exports = { CreateFixedRejectionSender };
