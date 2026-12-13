'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

// I let any signed-in person read their own messages. Nobody can ask for someone else's, because I only ever
// pass the signed-in person to the service.
function CreateMessageRouter({ messageService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);
  router.get('/', (req, res) => {
    const result = messageService.ListMessagesForUser(req.currentUser);
    return res.status(result.status).json({ messages: result.messages });
  });
  return router;
}

module.exports = { CreateMessageRouter };
