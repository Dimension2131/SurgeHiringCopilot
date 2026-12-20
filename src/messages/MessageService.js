'use strict';

function CreateMessageService({ messageStore, emailService, logger }) {
  function SendMessage({ userId, subject, body, invite }) {
    messageStore.InsertMessage(userId, subject, body);
    const recipient = messageStore.FindRecipient(userId);
    if (!emailService || !recipient || !recipient.email) return;
    Promise.resolve()
      .then(() => emailService.Send({ to: recipient.email, redirectUsername: recipient.username, subject, text: body, invite: invite || undefined }))
      .catch((error) => logger.LogWarn('Could not send the email copy of a message: ' + error.message));
  }

  function ListMessagesForUser(user) {
    return { ok: true, status: 200, messages: messageStore.ListMessagesForUser(user.id) };
  }

  return { SendMessage, ListMessagesForUser };
}

module.exports = { CreateMessageService };
