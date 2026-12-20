'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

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
