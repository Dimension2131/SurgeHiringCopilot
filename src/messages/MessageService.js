'use strict';

// I send messages: I always save the in-app message first, and then try to email a copy. A failed email never
// undoes or blocks the message, because the in-app message is the source of truth.
function CreateMessageService({ messageStore, emailService, logger }) {
  // I save a message for one person and start an email copy if they have an address. I do not wait for the
  // email, so a slow mail server cannot hold up a booking.
  function SendMessage({ userId, subject, body, invite }) {
    messageStore.InsertMessage(userId, subject, body);
    const recipient = messageStore.FindRecipient(userId);
    if (!emailService || !recipient || !recipient.email) return;
    Promise.resolve()
      .then(() => emailService.Send({ to: recipient.email, redirectUsername: recipient.username, subject, text: body, invite: invite || undefined }))
      .catch((error) => logger.LogWarn('Could not send the email copy of a message: ' + error.message));
  }

  // I list the signed-in person's own messages, newest first.
  function ListMessagesForUser(user) {
    return { ok: true, status: 200, messages: messageStore.ListMessagesForUser(user.id) };
  }

  return { SendMessage, ListMessagesForUser };
}

module.exports = { CreateMessageService };
