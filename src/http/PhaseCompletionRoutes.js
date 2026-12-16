'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

// I expose the marking of unscored interview phases as completed: the list of phases the signed-in person can
// complete, and the one action. I only check that someone is signed in and pass them to the service, which checks
// the role and the assignment itself.
function CreatePhaseCompletionRouter({ progressService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I send a service result back as it is.
  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/', (req, res) => SendResult(res, progressService.ListPhasesToComplete(req.currentUser)));
  router.post('/', (req, res) => SendResult(res, progressService.MarkPhaseCompleted(req.currentUser, req.body)));

  return router;
}

module.exports = { CreatePhaseCompletionRouter };
