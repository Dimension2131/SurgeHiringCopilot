'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreateOutcomeMessageRouter({ outcomeService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/', (req, res) => SendResult(res, outcomeService.ListWaitingMessages(req.currentUser)));
  router.post('/:messageId/send', (req, res) => SendResult(res, outcomeService.SendOutcomeMessage(req.currentUser, Number(req.params.messageId), req.body)));
  router.post('/:messageId/retry', (req, res) => SendResult(res, outcomeService.RetryOutcomeDraft(req.currentUser, Number(req.params.messageId))));

  return router;
}

module.exports = { CreateOutcomeMessageRouter };
