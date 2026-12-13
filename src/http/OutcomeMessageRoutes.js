'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

// I expose HR's outcome messages: the list of drafts waiting, sending one, and asking again for a failed draft. I only
// check that someone is signed in and pass them to the service, which checks the role itself.
function CreateOutcomeMessageRouter({ outcomeService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I send a service result back as it is.
  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/', (req, res) => SendResult(res, outcomeService.ListWaitingMessages(req.currentUser)));
  router.post('/:messageId/send', (req, res) => SendResult(res, outcomeService.SendOutcomeMessage(req.currentUser, Number(req.params.messageId), req.body)));
  router.post('/:messageId/retry', (req, res) => SendResult(res, outcomeService.RetryOutcomeDraft(req.currentUser, Number(req.params.messageId))));

  return router;
}

module.exports = { CreateOutcomeMessageRouter };
